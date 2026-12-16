import React, { useEffect, useRef, useState } from 'react';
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
  where,
  writeBatch,
} from 'firebase/firestore';
import {
  ArrowLeft,
  Award,
  Bookmark,
  Copy,
  CornerDownRight,
  Crop,
  EyeOff,
  Film,
  Flag,
  Gamepad2,
  Heart,
  Image as ImageIcon,
  Lock,
  MapPin,
  MessageCircle,
  MoreHorizontal,
  Play,
  Plus,
  Radio,
  Scissors,
  Search,
  Send,
  Trash2,
  Type,
  Upload,
  UserCheck,
  UserPlus,
  Users,
  X,
} from 'lucide-react';
import { AnimatePresence, motion } from 'motion/react';
import { db, handleFirestoreError, OperationType } from '../firebase';
import {
  DmPrivacy,
  FeedPost,
  GamerDirectoryEntry,
  LiveStream,
  PostComment,
  PostType,
  UserProfile,
  VALIDATION_LIMITS,
} from '../types';
import {
  applyVideoTrimToUrl,
  getVideoPosterUrl,
  optimizeMediaDeliveryUrl,
  uploadToCloudinary,
} from '../utils/cloudinary';
import { canStartDirectMessage, followUser, unfollowUser } from '../utils/follows';
import { formatCompactNumber, formatRelativeTime } from '../utils/media';
import { extractTimestampMs, isStreamFreshlyLive } from '../utils/streams';
import { getThoughtTheme, THOUGHT_THEMES } from '../utils/thoughtThemes';
import { FeedVideoPlayer } from './FeedVideoPlayer';
import { MediaEditorModal } from './MediaEditorModal';

interface HomeFeedViewProps {
  currentUserId: string | null;
  profile: UserProfile | null;
  onRequireAuth: () => void;
  onNavigateLive: (streamId?: string) => void;
  onStartDirectChat?: (gamer: GamerDirectoryEntry) => void;
  onOpenGlobalSearch?: () => void;
}

type FeedFilter = 'all' | PostType;

const GAME_TAGS = [
  'Free Fire',
  'PUBG Mobile',
  'DLS 27',
  'eFootball',
  'FC Mobile',
  'COD Mobile',
  'Valorant',
  'Apex Legends',
  'Counter-Strike 2',
  'Rocket League',
  'Tekken 8',
];

function getHiddenStorageKey(uid: string | null): string {
  return `kodax_hidden_posts_${uid || 'guest'}`;
}

export function HomeFeedView({
  currentUserId,
  profile,
  onRequireAuth,
  onNavigateLive,
  onStartDirectChat,
  onOpenGlobalSearch,
}: HomeFeedViewProps) {
  const [posts, setPosts] = useState<FeedPost[]>([]);
  const [optimisticPosts, setOptimisticPosts] = useState<FeedPost[]>([]);
  const [hiddenPostIds, setHiddenPostIds] = useState<Set<string>>(() => {
    try {
      const raw = localStorage.getItem(getHiddenStorageKey(currentUserId));
      return raw ? new Set(JSON.parse(raw) as string[]) : new Set();
    } catch {
      return new Set();
    }
  });
  const [filter, setFilter] = useState<FeedFilter>('all');
  const [feedMode, setFeedMode] = useState<'forYou' | 'following'>('forYou');
  const [likedIds, setLikedIds] = useState<Set<string>>(new Set());
  const [savedIds, setSavedIds] = useState<Set<string>>(new Set());
  const [followingIds, setFollowingIds] = useState<Set<string>>(new Set());
  const [followerIds, setFollowerIds] = useState<Set<string>>(new Set());
  const [followBusyUid, setFollowBusyUid] = useState<string | null>(null);
  const [liveStreams, setLiveStreams] = useState<LiveStream[]>([]);
  const [doubleTapHeartId, setDoubleTapHeartId] = useState<string | null>(null);
  const [composerOpen, setComposerOpen] = useState(false);
  const [feedToast, setFeedToast] = useState<string | null>(null);

  // User search modal state
  const [searchOpen, setSearchOpen] = useState(false);
  const [userSearchQuery, setUserSearchQuery] = useState('');
  const [directoryUsers, setDirectoryUsers] = useState<GamerDirectoryEntry[]>([]);
  const [selectedSearchUser, setSelectedSearchUser] = useState<GamerDirectoryEntry | null>(null);

  // Creator profile modal (tapping creator name or avatar on Home post)
  const [creatorTarget, setCreatorTarget] = useState<{
    uid: string;
    displayName: string;
    handle: string;
    avatarUrl?: string;
    coverUrl?: string;
    favoriteGame?: string;
    bio?: string;
    region?: string;
    experienceLevel?: string;
    playStyle?: string;
    dmPrivacy?: DmPrivacy;
    followerCount?: number;
    followingCount?: number;
    isStarter?: boolean;
  } | null>(null);
  const [creatorImageLightbox, setCreatorImageLightbox] = useState<{
    url: string;
    label: string;
  } | null>(null);

  // Post options three-dots menu & delete confirmation modal
  const [menuPost, setMenuPost] = useState<FeedPost | null>(null);
  const [deleteConfirmPost, setDeleteConfirmPost] = useState<FeedPost | null>(null);
  const [deletingBusy, setDeletingBusy] = useState(false);

  // Composer state with secret background upload + instant preview + media crop/trim
  const [postType, setPostType] = useState<PostType>('image');
  const [content, setContent] = useState('');
  const [thoughtBg, setThoughtBg] = useState('obsidian');
  const [gameTag, setGameTag] = useState('Free Fire');
  const [mediaUrl, setMediaUrl] = useState('');
  const [localPreviewUrl, setLocalPreviewUrl] = useState('');
  const [selectedFileName, setSelectedFileName] = useState('');
  const [selectedFileSize, setSelectedFileSize] = useState(0);
  const [editorMode, setEditorMode] = useState<'image' | 'video' | null>(null);
  const [videoTrim, setVideoTrim] = useState<{ start: number; end: number } | null>(null);
  const [composerError, setComposerError] = useState<string | null>(null);
  const fileInputRef = useRef<HTMLInputElement | null>(null);
  const videoInputRef = useRef<HTMLInputElement | null>(null);
  const uploadPromiseRef = useRef<Promise<string> | null>(null);
  const uploadSessionRef = useRef(0);

  // Comments drawer state
  const [activeCommentPost, setActiveCommentPost] = useState<FeedPost | null>(null);
  const [comments, setComments] = useState<PostComment[]>([]);
  const [commentText, setCommentText] = useState('');
  const [replyToComment, setReplyToComment] = useState<PostComment | null>(null);
  const [submittingComment, setSubmittingComment] = useState(false);
  const [likeBusyId, setLikeBusyId] = useState<string | null>(null);
  const commentInputRef = useRef<HTMLInputElement | null>(null);

  const showToast = (message: string) => {
    setFeedToast(message);
    window.setTimeout(() => {
      setFeedToast((prev) => (prev === message ? null : prev));
    }, 2800);
  };

  useEffect(() => {
    try {
      const raw = localStorage.getItem(getHiddenStorageKey(currentUserId));
      setHiddenPostIds(raw ? new Set(JSON.parse(raw) as string[]) : new Set());
    } catch {
      setHiddenPostIds(new Set());
    }
  }, [currentUserId]);

  const [streamNowTick, setStreamNowTick] = useState(() => Date.now());

  useEffect(() => {
    const timer = window.setInterval(() => {
      setStreamNowTick(Date.now());
    }, 20_000);
    return () => window.clearInterval(timer);
  }, []);

  useEffect(() => {
    if (profile?.favoriteGame) {
      setGameTag(profile.favoriteGame);
    }
  }, [profile?.favoriteGame]);

  // Subscribe to public posts
  useEffect(() => {
    const postsQuery = query(
      collection(db, 'posts'),
      where('visibility', '==', 'public'),
      orderBy('createdAt', 'desc'),
      limit(30)
    );

    const unsubscribe = onSnapshot(
      postsQuery,
      (snapshot) => {
        if (snapshot.empty) {
          setPosts([]);
          return;
        }
        const loaded: FeedPost[] = snapshot.docs
          .filter((d) => !d.id.startsWith('starter-post-'))
          .map((d) => {
            const data = d.data();
            const createdMs =
              data.createdAt && typeof data.createdAt.toMillis === 'function'
                ? data.createdAt.toMillis()
                : Date.now();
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
              mediaChunkCount: data.mediaChunkCount ? Number(data.mediaChunkCount) : undefined,
              mediaMimeType: data.mediaMimeType ? String(data.mediaMimeType) : undefined,
              gameTag: String(data.gameTag || 'Gaming'),
              visibility: 'public',
              likeCount: Number(data.likeCount || 0),
              commentCount: Number(data.commentCount || 0),
              createdAtMs: createdMs,
            };
          });
        setPosts(loaded);
      },
      (error) => {
        handleFirestoreError(error, OperationType.LIST, 'posts');
      }
    );

    return unsubscribe;
  }, []);

  // Subscribe to user's liked posts index
  useEffect(() => {
    if (!currentUserId) {
      setLikedIds(new Set());
      return;
    }
    const likedRef = collection(db, 'users', currentUserId, 'likedPosts');
    const unsubscribe = onSnapshot(
      query(likedRef, limit(100)),
      (snapshot) => {
        const next = new Set<string>();
        snapshot.docs.forEach((d) => next.add(d.id));
        setLikedIds(next);
      },
      (error) => {
        handleFirestoreError(error, OperationType.LIST, `users/${currentUserId}/likedPosts`);
      }
    );
    return unsubscribe;
  }, [currentUserId]);

  // Subscribe to user's saved posts index
  useEffect(() => {
    if (!currentUserId) {
      setSavedIds(new Set());
      return;
    }
    const savedRef = collection(db, 'users', currentUserId, 'savedPosts');
    const unsubscribe = onSnapshot(
      query(savedRef, limit(100)),
      (snapshot) => {
        const next = new Set<string>();
        snapshot.docs.forEach((d) => next.add(d.id));
        setSavedIds(next);
      },
      (error) => {
        handleFirestoreError(error, OperationType.LIST, `users/${currentUserId}/savedPosts`);
      }
    );
    return unsubscribe;
  }, [currentUserId]);

  // Subscribe to user's following & followers sets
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
      (snapshot) => {
        const next = new Set<string>();
        snapshot.docs.forEach((d) => next.add(d.id));
        setFollowingIds(next);
      },
      (error) => {
        handleFirestoreError(error, OperationType.LIST, `users/${currentUserId}/following`);
      }
    );

    const unsubFollowers = onSnapshot(
      query(
        collection(db, 'users', currentUserId, 'followers'),
        where('userId', '==', currentUserId),
        limit(200)
      ),
      (snapshot) => {
        const next = new Set<string>();
        snapshot.docs.forEach((d) => next.add(d.id));
        setFollowerIds(next);
      },
      (error) => {
        handleFirestoreError(error, OperationType.LIST, `users/${currentUserId}/followers`);
      }
    );

    return () => {
      unsubFollowing();
      unsubFollowers();
    };
  }, [currentUserId]);

  // Subscribe to public live streams for the Following Live strip
  useEffect(() => {
    const q = query(
      collection(db, 'streams'),
      where('visibility', '==', 'public'),
      orderBy('startedAt', 'desc'),
      limit(25)
    );
    const unsub = onSnapshot(
      q,
      (snap) => {
        const nowMs = Date.now();
        const active: LiveStream[] = snap.docs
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
        setLiveStreams(active);
      },
      () => {}
    );
    return unsub;
  }, []);

  // Subscribe to comments for active post drawer
  useEffect(() => {
    setReplyToComment(null);
    if (!activeCommentPost || activeCommentPost.isStarter) {
      setComments([]);
      return;
    }

    const commentsQuery = query(
      collection(db, 'posts', activeCommentPost.id, 'comments'),
      orderBy('createdAt', 'asc'),
      limit(80)
    );

    const unsubscribe = onSnapshot(
      commentsQuery,
      (snapshot) => {
        const loaded: PostComment[] = snapshot.docs.map((d) => {
          const data = d.data();
          return {
            id: d.id,
            postId: activeCommentPost.id,
            authorId: String(data.authorId || ''),
            authorName: String(data.authorName || 'Player'),
            authorHandle: String(data.authorHandle || 'kodax'),
            authorAvatar: data.authorAvatar ? String(data.authorAvatar) : undefined,
            text: String(data.text || ''),
            parentCommentId: data.parentCommentId ? String(data.parentCommentId) : undefined,
            replyToAuthorHandle: data.replyToAuthorHandle
              ? String(data.replyToAuthorHandle)
              : undefined,
            replyToSnippet: data.replyToSnippet ? String(data.replyToSnippet) : undefined,
            createdAtMs:
              data.createdAt && typeof data.createdAt.toMillis === 'function'
                ? data.createdAt.toMillis()
                : Date.now(),
          };
        });
        setComments(loaded);
      },
      (error) => {
        handleFirestoreError(error, OperationType.LIST, `posts/${activeCommentPost.id}/comments`);
      }
    );

    return unsubscribe;
  }, [activeCommentPost?.id, activeCommentPost?.isStarter]);

  // Subscribe to searchable gamer directory when user search modal is open
  useEffect(() => {
    if (!searchOpen || !currentUserId) {
      setDirectoryUsers([]);
      return;
    }

    const dirQuery = query(
      collection(db, 'gamerDirectory'),
      where('searchable', '==', true),
      limit(80)
    );

    const unsubscribe = onSnapshot(
      dirQuery,
      (snapshot) => {
        const list: GamerDirectoryEntry[] = snapshot.docs.map((d) => {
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
        setDirectoryUsers(list);
      },
      (error) => {
        handleFirestoreError(error, OperationType.LIST, 'gamerDirectory');
      }
    );

    return unsubscribe;
  }, [searchOpen, currentUserId]);

  const clearMediaDraft = (revokePreview = true) => {
    uploadSessionRef.current += 1;
    uploadPromiseRef.current = null;
    if (revokePreview && localPreviewUrl && localPreviewUrl.startsWith('blob:')) {
      URL.revokeObjectURL(localPreviewUrl);
    }
    setLocalPreviewUrl('');
    setMediaUrl('');
    setSelectedFileName('');
    setSelectedFileSize(0);
    setVideoTrim(null);
    setEditorMode(null);
  };

  const startSilentBackgroundUpload = (
    file: File,
    kind: 'image' | 'video',
    previewUrlToUse?: string
  ) => {
    uploadSessionRef.current += 1;
    const sessionId = uploadSessionRef.current;
    const previewUrl = previewUrlToUse || URL.createObjectURL(file);
    setLocalPreviewUrl(previewUrl);
    setMediaUrl('');
    setSelectedFileName(file.name);
    setSelectedFileSize(file.size);

    const silentPromise = uploadToCloudinary(file, {
      folder: 'kodax/posts',
      resourceType: kind,
    }).then((res) => {
      if (uploadSessionRef.current === sessionId) {
        setMediaUrl(res.secureUrl);
      }
      return res.secureUrl;
    });

    // Attach catch so unhandled rejection never crashes while user is typing
    silentPromise.catch(() => {});
    uploadPromiseRef.current = silentPromise;
  };

  // Start uploading silently in the background immediately upon selecting gallery file.
  // Never reveal upload progress, percentage, or status messages to the user.
  const handleGalleryUpload = (
    e: React.ChangeEvent<HTMLInputElement>,
    kind: 'image' | 'video'
  ) => {
    const file = e.target.files?.[0];
    e.target.value = '';
    if (!file) return;

    if (!currentUserId) {
      onRequireAuth();
      return;
    }

    setComposerError(null);
    clearMediaDraft(true);

    const maxBytes = kind === 'video' ? 100 * 1024 * 1024 : 20 * 1024 * 1024;
    if (file.size > maxBytes) {
      setComposerError(
        kind === 'video' ? 'Video must be 100 MB or smaller.' : 'Photo must be 20 MB or smaller.'
      );
      return;
    }

    startSilentBackgroundUpload(file, kind);
  };

  const handleCreatePost = (e: React.FormEvent) => {
    e.preventDefault();
    if (!currentUserId || !profile) {
      onRequireAuth();
      return;
    }

    const trimmed = content.trim();
    if (!trimmed) {
      setComposerError('Add a caption or thought before posting.');
      return;
    }
    if (trimmed.length > VALIDATION_LIMITS.POST_CONTENT_MAX) {
      setComposerError(
        `Post text must be ${VALIDATION_LIMITS.POST_CONTENT_MAX} characters or fewer.`
      );
      return;
    }

    const hasMedia = Boolean(localPreviewUrl || mediaUrl.trim());
    if (postType === 'image' && !hasMedia) {
      setComposerError('Choose a photo from your gallery or paste an image URL.');
      return;
    }
    if (postType === 'video' && !hasMedia) {
      setComposerError('Choose a video from your gallery or paste a direct MP4/WebM URL.');
      return;
    }

    // Snapshot draft values & close composer instantaneously (secret background publish)
    const postRef = doc(collection(db, 'posts'));
    const draftId = postRef.id;
    const draftType = postType;
    const draftThoughtBg = thoughtBg;
    const draftTrim = videoTrim;
    const draftGameTag =
      gameTag.trim().slice(0, VALIDATION_LIMITS.GAME_TAG_MAX) || 'Gaming';
    const draftPreviewUrl = localPreviewUrl;
    const draftDirectUrl = mediaUrl.trim();
    const pendingUpload = uploadPromiseRef.current;
    const authorSnapshot = {
      authorId: currentUserId,
      authorName: profile.displayName.slice(0, VALIDATION_LIMITS.DISPLAY_NAME_MAX),
      authorHandle: profile.handle.slice(0, VALIDATION_LIMITS.HANDLE_MAX),
      authorAvatar:
        profile.avatarUrl && profile.avatarUrl.length <= VALIDATION_LIMITS.MEDIA_URL_MAX
          ? profile.avatarUrl
          : undefined,
    };

    const rawOptimisticMedia = draftPreviewUrl || draftDirectUrl || undefined;
    const optimisticEntry: FeedPost = {
      id: draftId,
      authorId: authorSnapshot.authorId,
      authorName: authorSnapshot.authorName,
      authorHandle: authorSnapshot.authorHandle,
      authorAvatar: authorSnapshot.authorAvatar,
      type: draftType,
      content: trimmed,
      thoughtBg: draftType === 'thought' ? draftThoughtBg : undefined,
      mediaUrl:
        draftType === 'video' && rawOptimisticMedia && draftTrim
          ? applyVideoTrimToUrl(rawOptimisticMedia, draftTrim.start, draftTrim.end)
          : rawOptimisticMedia,
      gameTag: draftGameTag,
      visibility: 'public',
      likeCount: 0,
      commentCount: 0,
      createdAtMs: Date.now(),
    };

    setOptimisticPosts((prev) => [optimisticEntry, ...prev]);

    // Reset composer immediately without revoking blob preview yet
    clearMediaDraft(false);
    setContent('');
    setThoughtBg('obsidian');
    setComposerError(null);
    setPostType('image');
    setComposerOpen(false);

    // Finish background media upload + Firestore commit silently
    void (async () => {
      try {
        let finalMediaUrl = draftDirectUrl;
        if ((draftType === 'image' || draftType === 'video') && pendingUpload) {
          finalMediaUrl = await pendingUpload;
        }
        if ((draftType === 'image' || draftType === 'video') && !finalMediaUrl) {
          throw new Error('Unable to attach media.');
        }
        if (draftType === 'video' && draftTrim && finalMediaUrl && !finalMediaUrl.startsWith('data:video/')) {
          finalMediaUrl = applyVideoTrimToUrl(finalMediaUrl, draftTrim.start, draftTrim.end);
        }

        const payload: Record<string, unknown> = {
          authorId: authorSnapshot.authorId,
          authorName: authorSnapshot.authorName,
          authorHandle: authorSnapshot.authorHandle,
          type: draftType,
          content: trimmed,
          gameTag: draftGameTag,
          visibility: 'public',
          likeCount: 0,
          commentCount: 0,
          createdAt: serverTimestamp(),
          updatedAt: serverTimestamp(),
        };
        if (draftType === 'thought') {
          payload.thoughtBg = draftThoughtBg;
        }
        if (authorSnapshot.authorAvatar) {
          payload.authorAvatar = authorSnapshot.authorAvatar;
        }

        if (draftType === 'video' && finalMediaUrl && finalMediaUrl.startsWith('data:video/')) {
          const rawDataUrl = finalMediaUrl.split('#')[0];
          const CHUNK_SIZE = 450000;
          const chunks: string[] = [];
          for (let offset = 0; offset < rawDataUrl.length; offset += CHUNK_SIZE) {
            chunks.push(rawDataUrl.slice(offset, offset + CHUNK_SIZE));
          }
          if (chunks.length === 0 || chunks.length > 40) {
            throw new Error('Video is too large. Please pick a shorter clip (5 MB max).');
          }

          const semiIdx = rawDataUrl.indexOf(';');
          const mimeType =
            semiIdx > 5 ? rawDataUrl.slice(5, semiIdx).slice(0, 80) : 'video/mp4';

          payload.mediaChunkCount = chunks.length;
          payload.mediaMimeType = mimeType;

          // Create parent post first so Firestore mediaChunks rule can verify authorId
          await setDoc(postRef, payload);

          try {
            for (let start = 0; start < chunks.length; start += 8) {
              const chunkBatch = writeBatch(db);
              const slice = chunks.slice(start, start + 8);
              slice.forEach((chunkData, sliceIdx) => {
                const idx = start + sliceIdx;
                const chunkRef = doc(db, 'posts', draftId, 'mediaChunks', `chunk_${idx}`);
                chunkBatch.set(chunkRef, {
                  postId: draftId,
                  authorId: authorSnapshot.authorId,
                  index: idx,
                  data: chunkData,
                  createdAt: serverTimestamp(),
                });
              });
              await chunkBatch.commit();
            }
          } catch (chunkErr) {
            await deleteDoc(postRef).catch(() => {});
            throw chunkErr;
          }
        } else {
          if ((draftType === 'image' || draftType === 'video') && finalMediaUrl) {
            payload.mediaUrl = finalMediaUrl;
          }
          await setDoc(postRef, payload);
        }

        window.setTimeout(() => {
          setOptimisticPosts((prev) => prev.filter((p) => p.id !== draftId));
          if (draftPreviewUrl && draftPreviewUrl.startsWith('blob:')) {
            URL.revokeObjectURL(draftPreviewUrl);
          }
        }, 450);
      } catch (err) {
        setOptimisticPosts((prev) => prev.filter((p) => p.id !== draftId));
        if (draftPreviewUrl && draftPreviewUrl.startsWith('blob:')) {
          URL.revokeObjectURL(draftPreviewUrl);
        }
        if (err instanceof Error && err.message.startsWith('{')) {
          handleFirestoreError(err, OperationType.CREATE, `posts/${draftId}`);
        } else {
          const msg =
            err instanceof Error && err.message
              ? err.message
              : 'Could not publish post. Please try again.';
          showToast(msg);
        }
      }
    })();
  };

  const sendPostNotification = (
    recipientId: string,
    type: 'like' | 'comment',
    postId: string,
    snippet: string
  ) => {
    if (!currentUserId || !profile || !recipientId || recipientId === currentUserId) return;
    if (profile.handle.length < 2) return;

    const notifRef = doc(collection(db, 'users', recipientId, 'notifications'));
    const payload: Record<string, unknown> = {
      recipientId,
      actorId: currentUserId,
      actorName: profile.displayName.slice(0, VALIDATION_LIMITS.DISPLAY_NAME_MAX),
      actorHandle: profile.handle.slice(0, VALIDATION_LIMITS.HANDLE_MAX),
      type,
      postId,
      snippet: snippet.slice(0, 140),
      read: false,
      createdAt: serverTimestamp(),
    };
    if (profile.avatarUrl && profile.avatarUrl.length <= VALIDATION_LIMITS.MEDIA_URL_MAX) {
      payload.actorAvatar = profile.avatarUrl;
    }
    void setDoc(notifRef, payload).catch(() => {});
  };

  const handleToggleLike = async (post: FeedPost, forceLikeOnly = false) => {
    if (!currentUserId) {
      onRequireAuth();
      return;
    }
    if (post.isStarter) {
      setLikedIds((prev) => {
        const next = new Set(prev);
        if (next.has(post.id)) {
          if (!forceLikeOnly) next.delete(post.id);
        } else {
          next.add(post.id);
        }
        return next;
      });
      return;
    }
    if (likeBusyId === post.id) return;

    const alreadyLiked = likedIds.has(post.id);
    if (forceLikeOnly && alreadyLiked) return;

    setLikeBusyId(post.id);
    const postRef = doc(db, 'posts', post.id);
    const postLikeRef = doc(db, 'posts', post.id, 'likes', currentUserId);
    const userLikedRef = doc(db, 'users', currentUserId, 'likedPosts', post.id);

    try {
      const batch = writeBatch(db);
      if (alreadyLiked) {
        batch.delete(postLikeRef);
        batch.delete(userLikedRef);
        batch.update(postRef, {
          likeCount: Math.max(0, post.likeCount - 1),
          updatedAt: serverTimestamp(),
        });
      } else {
        batch.set(postLikeRef, {
          userId: currentUserId,
          postId: post.id,
          createdAt: serverTimestamp(),
        });
        batch.set(userLikedRef, {
          userId: currentUserId,
          postId: post.id,
          createdAt: serverTimestamp(),
        });
        batch.update(postRef, {
          likeCount: post.likeCount + 1,
          updatedAt: serverTimestamp(),
        });
      }
      await batch.commit();

      if (!alreadyLiked) {
        sendPostNotification(post.authorId, 'like', post.id, post.content);
      }
    } catch (error) {
      handleFirestoreError(error, OperationType.WRITE, `posts/${post.id}/likes/${currentUserId}`);
    } finally {
      setLikeBusyId(null);
    }
  };

  const handleDoubleTap = (post: FeedPost) => {
    setDoubleTapHeartId(post.id);
    setTimeout(() => {
      setDoubleTapHeartId((curr) => (curr === post.id ? null : curr));
    }, 650);
    if (currentUserId) {
      void handleToggleLike(post, true);
    }
  };

  const handleAddComment = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!activeCommentPost) return;
    if (!currentUserId || !profile) {
      onRequireAuth();
      return;
    }
    if (activeCommentPost.isStarter) return;

    const trimmed = commentText.trim();
    if (!trimmed || trimmed.length > VALIDATION_LIMITS.COMMENT_TEXT_MAX) return;

    const targetReply = replyToComment;

    setSubmittingComment(true);
    const commentRef = doc(collection(db, 'posts', activeCommentPost.id, 'comments'));
    const postRef = doc(db, 'posts', activeCommentPost.id);

    try {
      const batch = writeBatch(db);
      const commentPayload: Record<string, unknown> = {
        postId: activeCommentPost.id,
        authorId: currentUserId,
        authorName: profile.displayName.slice(0, VALIDATION_LIMITS.DISPLAY_NAME_MAX),
        authorHandle: profile.handle.slice(0, VALIDATION_LIMITS.HANDLE_MAX),
        text: trimmed,
        createdAt: serverTimestamp(),
      };
      if (profile.avatarUrl && profile.avatarUrl.length <= VALIDATION_LIMITS.MEDIA_URL_MAX) {
        commentPayload.authorAvatar = profile.avatarUrl;
      }
      if (targetReply) {
        const rootParentId = targetReply.parentCommentId || targetReply.id;
        if (/^[a-zA-Z0-9_\-]+$/.test(rootParentId)) {
          commentPayload.parentCommentId = rootParentId;
          commentPayload.replyToAuthorHandle = targetReply.authorHandle.slice(
            0,
            VALIDATION_LIMITS.HANDLE_MAX
          );
          if (targetReply.text.trim()) {
            commentPayload.replyToSnippet = targetReply.text.trim().slice(0, 140);
          }
        }
      }
      batch.set(commentRef, commentPayload);
      batch.update(postRef, {
        commentCount: activeCommentPost.commentCount + 1,
        updatedAt: serverTimestamp(),
      });
      await batch.commit();

      sendPostNotification(
        activeCommentPost.authorId,
        'comment',
        activeCommentPost.id,
        trimmed
      );
      if (
        targetReply &&
        targetReply.authorId &&
        targetReply.authorId !== currentUserId &&
        targetReply.authorId !== activeCommentPost.authorId
      ) {
        sendPostNotification(
          targetReply.authorId,
          'comment',
          activeCommentPost.id,
          `Replied to you: ${trimmed}`
        );
      }

      setActiveCommentPost((prev) =>
        prev ? { ...prev, commentCount: prev.commentCount + 1 } : null
      );
      setCommentText('');
      setReplyToComment(null);
    } catch (error) {
      handleFirestoreError(
        error,
        OperationType.CREATE,
        `posts/${activeCommentPost.id}/comments/${commentRef.id}`
      );
    } finally {
      setSubmittingComment(false);
    }
  };

  const handleConfirmDeletePost = async () => {
    if (
      !deleteConfirmPost ||
      !currentUserId ||
      deleteConfirmPost.authorId !== currentUserId ||
      deleteConfirmPost.isStarter
    ) {
      return;
    }
    setDeletingBusy(true);
    try {
      await deleteDoc(doc(db, 'posts', deleteConfirmPost.id));
      setDeleteConfirmPost(null);
      showToast('Post deleted.');
    } catch (error) {
      handleFirestoreError(error, OperationType.DELETE, `posts/${deleteConfirmPost.id}`);
    } finally {
      setDeletingBusy(false);
    }
  };

  const toggleSave = async (postId: string) => {
    if (!currentUserId) {
      onRequireAuth();
      return;
    }
    const alreadySaved = savedIds.has(postId);
    const ref = doc(db, 'users', currentUserId, 'savedPosts', postId);
    try {
      if (alreadySaved) {
        await deleteDoc(ref);
        showToast('Removed from saved.');
      } else {
        await setDoc(ref, {
          userId: currentUserId,
          postId,
          createdAt: serverTimestamp(),
        });
        showToast('Saved to your profile.');
      }
    } catch (error) {
      handleFirestoreError(
        error,
        OperationType.WRITE,
        `users/${currentUserId}/savedPosts/${postId}`
      );
    }
  };

  const hidePostFromFeed = (postId: string, toastMsg: string) => {
    setHiddenPostIds((prev) => {
      const next = new Set(prev);
      next.add(postId);
      try {
        localStorage.setItem(getHiddenStorageKey(currentUserId), JSON.stringify(Array.from(next)));
      } catch {
        // ignore storage quota errors
      }
      return next;
    });
    setMenuPost(null);
    showToast(toastMsg);
  };

  const handleToggleFollow = async (target: {
    uid: string;
    displayName: string;
    handle: string;
    avatarUrl?: string;
  }) => {
    if (!currentUserId || !profile) {
      onRequireAuth();
      return;
    }
    if (!target.uid || target.uid === currentUserId || followBusyUid === target.uid) return;

    const currentlyFollowing = followingIds.has(target.uid);
    setFollowBusyUid(target.uid);
    try {
      if (currentlyFollowing) {
        await unfollowUser(currentUserId, target.uid);
        setCreatorTarget((curr) =>
          curr && curr.uid === target.uid
            ? { ...curr, followerCount: Math.max(0, (curr.followerCount || 1) - 1) }
            : curr
        );
      } else {
        await followUser(currentUserId, profile, target);
        setCreatorTarget((curr) =>
          curr && curr.uid === target.uid
            ? { ...curr, followerCount: (curr.followerCount || 0) + 1 }
            : curr
        );
      }
    } finally {
      setFollowBusyUid(null);
    }
  };

  const handleDirectChatCheck = async (target: {
    uid: string;
    displayName: string;
    handle: string;
    avatarUrl?: string;
    favoriteGame?: string;
    dmPrivacy?: DmPrivacy;
  }): Promise<boolean> => {
    if (!currentUserId) {
      onRequireAuth();
      return false;
    }
    const isMutual = followingIds.has(target.uid) && followerIds.has(target.uid);
    let privacy = target.dmPrivacy;
    if (!privacy) {
      try {
        const snap = await getDoc(doc(db, 'users', target.uid));
        if (snap.exists() && snap.data().dmPrivacy === 'mutuals') {
          privacy = 'mutuals';
        }
      } catch {
        // fallback
      }
    }

    if (!canStartDirectMessage(privacy, isMutual)) {
      showToast(`@${target.handle} only accepts new DMs from Mutual Follows.`);
      return false;
    }

    onStartDirectChat?.({
      uid: target.uid,
      displayName: target.displayName,
      handle: target.handle,
      avatarUrl: target.avatarUrl,
      favoriteGame: target.favoriteGame,
      dmPrivacy: privacy || 'everyone',
      searchable: true,
      updatedAtMs: Date.now(),
    });
    return true;
  };

  const handleOpenCreatorProfile = async (post: FeedPost) => {
    setCreatorTarget({
      uid: post.authorId,
      displayName: post.authorName,
      handle: post.authorHandle,
      avatarUrl: post.authorAvatar,
      favoriteGame: post.gameTag,
      isStarter: post.isStarter,
    });

    if (post.isStarter || !post.authorId) return;
    try {
      const [snap, followersSnap, followingSnap] = await Promise.all([
        getDoc(doc(db, 'users', post.authorId)),
        getDocs(
          query(
            collection(db, 'users', post.authorId, 'followers'),
            where('userId', '==', post.authorId),
            limit(200)
          )
        ),
        getDocs(
          query(
            collection(db, 'users', post.authorId, 'following'),
            where('userId', '==', post.authorId),
            limit(200)
          )
        ),
      ]);
      const d = snap.exists() ? snap.data() : {};
      setCreatorTarget((curr) =>
        curr && curr.uid === post.authorId
          ? {
              ...curr,
              displayName: String(d.displayName || curr.displayName),
              handle: String(d.handle || curr.handle),
              avatarUrl: d.avatarUrl ? String(d.avatarUrl) : curr.avatarUrl,
              coverUrl: d.coverUrl ? String(d.coverUrl) : undefined,
              bio: d.bio ? String(d.bio) : undefined,
              favoriteGame: d.favoriteGame ? String(d.favoriteGame) : curr.favoriteGame,
              region: d.region ? String(d.region) : undefined,
              experienceLevel: d.experienceLevel ? String(d.experienceLevel) : undefined,
              playStyle: d.playStyle ? String(d.playStyle) : undefined,
              dmPrivacy: d.dmPrivacy === 'mutuals' ? 'mutuals' : 'everyone',
              followerCount: followersSnap.size,
              followingCount: followingSnap.size,
            }
          : curr
      );
    } catch {
      // keep post-derived creator preview if profile fetch fails
    }
  };

  const combinedPosts = (() => {
    const seen = new Set<string>();
    const list: FeedPost[] = [];
    optimisticPosts.forEach((p) => {
      if (!seen.has(p.id)) {
        seen.add(p.id);
        list.push(p);
      }
    });
    posts.forEach((p) => {
      if (!seen.has(p.id)) {
        seen.add(p.id);
        list.push(p);
      }
    });
    return list;
  })();

  const followedLiveStreams = liveStreams.filter(
    (s) => followingIds.has(s.hostId) && isStreamFreshlyLive(s, streamNowTick)
  );

  const filteredPosts = combinedPosts
    .filter((p) => !hiddenPostIds.has(p.id))
    .filter((p) =>
      feedMode === 'following'
        ? !p.isStarter &&
          (followingIds.has(p.authorId) ||
            (Boolean(currentUserId) && p.authorId === currentUserId))
        : true
    )
    .filter((p) => (filter === 'all' ? true : p.type === filter));

  const searchableUsers = (() => {
    const map = new Map<string, GamerDirectoryEntry>();
    directoryUsers.forEach((u) => {
      map.set(u.uid, u);
    });
    posts.forEach((p) => {
      if (!p.authorId || map.has(p.authorId) || p.isStarter) return;
      map.set(p.authorId, {
        uid: p.authorId,
        displayName: p.authorName,
        handle: p.authorHandle,
        avatarUrl: p.authorAvatar,
        favoriteGame: p.gameTag,
        searchable: true,
        updatedAtMs: p.createdAtMs,
      });
    });
    const list = Array.from(map.values());
    const q = userSearchQuery.trim().toLowerCase().replace(/^@+/, '');
    if (!q) return list;
    return list.filter(
      (u) =>
        u.displayName.toLowerCase().includes(q) ||
        u.handle.toLowerCase().includes(q) ||
        (u.favoriteGame || '').toLowerCase().includes(q)
    );
  })();

  const selectedUserPosts = selectedSearchUser
    ? posts.filter((p) => p.authorId === selectedSearchUser.uid)
    : [];

  const creatorPosts = creatorTarget
    ? posts.filter((p) =>
        creatorTarget.isStarter
          ? p.authorHandle === creatorTarget.handle
          : p.authorId === creatorTarget.uid
      )
    : [];

  return (
    <div className="w-full max-w-5xl mx-auto px-0 sm:px-4 pt-3 pb-24 overflow-x-clip lg:grid lg:grid-cols-12 lg:gap-8">
      {/* Subtle Feedback Toast */}
      <AnimatePresence>
        {feedToast && (
          <motion.div
            initial={{ opacity: 0, y: -12 }}
            animate={{ opacity: 1, y: 0 }}
            exit={{ opacity: 0, y: -12 }}
            className="fixed top-16 left-1/2 -translate-x-1/2 z-50 px-4 py-2 rounded-full bg-[#0A0A0C] text-white text-xs font-semibold shadow-lg pointer-events-none"
          >
            {feedToast}
          </motion.div>
        )}
      </AnimatePresence>

      {/* Instagram-style Single Feed Column */}
      <div className="lg:col-span-7 max-w-[560px] w-full min-w-0 mx-auto space-y-3.5 overflow-x-clip">
        {/* For You / Following Primary Feed Switcher */}
        <div className="px-4 sm:px-0 flex items-center justify-between gap-2.5 min-w-0">
          <div className="grid grid-cols-2 p-1 rounded-full glass-surface flex-1 min-w-0 max-w-[260px]">
            <button
              type="button"
              onClick={() => setFeedMode('forYou')}
              className={`min-h-[38px] rounded-full text-sm font-bold transition-colors ${
                feedMode === 'forYou'
                  ? 'bg-[#0A0A0C] text-white shadow-sm'
                  : 'text-zinc-600 hover:text-[#0A0A0C]'
              }`}
            >
              For You
            </button>
            <button
              type="button"
              onClick={() => {
                if (!currentUserId) {
                  onRequireAuth();
                  return;
                }
                setFeedMode('following');
              }}
              className={`min-h-[38px] rounded-full text-sm font-bold transition-colors flex items-center justify-center gap-1.5 ${
                feedMode === 'following'
                  ? 'bg-[#0A0A0C] text-white shadow-sm'
                  : 'text-zinc-600 hover:text-[#0A0A0C]'
              }`}
            >
              <span>Following</span>
              {followedLiveStreams.length > 0 && (
                <span className="w-2 h-2 rounded-full bg-red-500 animate-pulse" />
              )}
            </button>
          </div>

          <div className="flex items-center gap-2 shrink-0">
            <button
              type="button"
              onClick={() => {
                if (onOpenGlobalSearch) {
                  onOpenGlobalSearch();
                  return;
                }
                setSelectedSearchUser(null);
                setSearchOpen(true);
              }}
              aria-label="Search Kodax"
              title="Search Kodax"
              className="min-h-[44px] min-w-[44px] rounded-full glass-surface text-[#0A0A0C] flex items-center justify-center hover:bg-white transition-colors shadow-sm"
            >
              <Search className="w-[18px] h-[18px]" />
            </button>

            <button
              type="button"
              onClick={() => {
                if (!currentUserId) {
                  onRequireAuth();
                  return;
                }
                setComposerOpen(true);
              }}
              className="min-h-[44px] px-4 py-2 rounded-full bg-[#0A0A0C] text-white text-sm font-semibold flex items-center gap-1.5 hover:bg-zinc-800 active:scale-[0.98] transition-all whitespace-nowrap shrink-0 shadow-sm"
            >
              <Plus className="w-4 h-4" />
              <span>Post</span>
            </button>
          </div>
        </div>

        {/* Media Type Filter Strip */}
        <div className="px-4 sm:px-0">
          <div className="inline-flex items-center gap-1 p-1 rounded-full glass-surface overflow-x-auto no-scrollbar max-w-full">
            {(
              [
                { id: 'all', label: 'All' },
                { id: 'image', label: 'Photos' },
                { id: 'video', label: 'Videos' },
                { id: 'thought', label: 'Thoughts' },
              ] as { id: FeedFilter; label: string }[]
            ).map((tab) => {
              const active = filter === tab.id;
              return (
                <button
                  key={tab.id}
                  type="button"
                  onClick={() => setFilter(tab.id)}
                  className={`min-h-[36px] px-3.5 py-1 rounded-full text-xs font-semibold transition-colors whitespace-nowrap shrink-0 ${
                    active
                      ? 'bg-[#0A0A0C] text-white'
                      : 'text-zinc-600 hover:text-[#0A0A0C]'
                  }`}
                >
                  {tab.label}
                </button>
              );
            })}
          </div>
        </div>

        {/* Live Now Strip for Followed Creators (visible on Following tab) */}
        {feedMode === 'following' && followedLiveStreams.length > 0 && (
          <div className="px-4 sm:px-0">
            <div className="glass-surface rounded-2xl p-3 space-y-2">
              <div className="flex items-center gap-1.5 text-xs font-bold uppercase tracking-wider text-red-600">
                <Radio className="w-3.5 h-3.5" />
                <span>Following Live Now</span>
              </div>
              <div className="flex items-center gap-2.5 overflow-x-auto no-scrollbar pb-0.5">
                {followedLiveStreams.map((stream) => (
                  <button
                    key={stream.id}
                    type="button"
                    onClick={() => onNavigateLive(stream.id)}
                    className="flex items-center gap-2.5 px-3 py-2 rounded-2xl bg-[#0A0A0C] text-white shrink-0 hover:bg-zinc-800 transition-colors text-left"
                  >
                    <div className="relative w-9 h-9 rounded-full bg-white text-[#0A0A0C] flex items-center justify-center text-xs font-bold overflow-hidden ring-2 ring-red-500">
                      {stream.hostAvatar ? (
                        <img
                          src={stream.hostAvatar}
                          alt={stream.hostName}
                          referrerPolicy="no-referrer"
                          className="w-full h-full object-cover"
                        />
                      ) : (
                        stream.hostName.slice(0, 2).toUpperCase()
                      )}
                    </div>
                    <div className="min-w-0 max-w-[140px]">
                      <p className="text-xs font-bold truncate">@{stream.hostHandle}</p>
                      <p className="text-[11px] text-zinc-400 truncate">{stream.gameTitle}</p>
                    </div>
                  </button>
                ))}
              </div>
            </div>
          </div>
        )}

        {/* Instagram Feed Cards */}
        <div className="divide-y divide-black/5 sm:divide-y-0 sm:space-y-5">
          {filteredPosts.length === 0 ? (
            <div className="mx-4 sm:mx-0 glass-surface rounded-3xl p-8 text-center space-y-3">
              <p className="font-display text-lg font-bold text-[#0A0A0C]">
                {feedMode === 'following'
                  ? 'Your Following feed is empty'
                  : 'No posts in this feed yet'}
              </p>
              <p className="text-sm text-zinc-500 max-w-sm mx-auto">
                {feedMode === 'following'
                  ? 'Follow creators from the For You feed or search gamers to see their posts and live streams here.'
                  : 'Share a photo, video clip, or gaming thought to populate the feed.'}
              </p>
              {feedMode === 'following' && (
                <div className="flex items-center justify-center gap-2 pt-1">
                  <button
                    type="button"
                    onClick={() => {
                      if (onOpenGlobalSearch) {
                        onOpenGlobalSearch();
                        return;
                      }
                      setSelectedSearchUser(null);
                      setSearchOpen(true);
                    }}
                    className="min-h-[42px] px-5 rounded-full bg-[#0A0A0C] text-white text-sm font-bold hover:bg-zinc-800 transition-colors"
                  >
                    Find Gamers
                  </button>
                  <button
                    type="button"
                    onClick={() => setFeedMode('forYou')}
                    className="min-h-[42px] px-5 rounded-full bg-zinc-100 text-[#0A0A0C] text-sm font-bold hover:bg-zinc-200 transition-colors"
                  >
                    Browse For You
                  </button>
                </div>
              )}
            </div>
          ) : (
            filteredPosts.map((post) => {
              const isLiked = likedIds.has(post.id);
              const isSaved = savedIds.has(post.id);
              const isFollowingAuthor = followingIds.has(post.authorId);
              const isFollowerAuthor = followerIds.has(post.authorId);
              const displayLikes =
                post.isStarter && isLiked ? post.likeCount + 1 : post.likeCount;

              return (
                <article
                  key={post.id}
                  className="bg-white/85 backdrop-blur-xl sm:glass-surface sm:rounded-3xl overflow-hidden"
                >
                  {/* IG Post Header */}
                  <div className="px-4 py-3.5 flex items-center justify-between gap-2">
                    <button
                      type="button"
                      onClick={() => void handleOpenCreatorProfile(post)}
                      className="flex items-center gap-3 min-w-0 flex-1 text-left group"
                    >
                      <div className="w-10 h-10 rounded-full bg-[#0A0A0C] text-white flex items-center justify-center text-sm font-bold shrink-0 overflow-hidden ring-1 ring-black/10">
                        {post.authorAvatar ? (
                          <img
                            src={post.authorAvatar}
                            alt={post.authorName}
                            referrerPolicy="no-referrer"
                            className="w-full h-full object-cover"
                          />
                        ) : (
                          post.authorName.slice(0, 2).toUpperCase()
                        )}
                      </div>
                      <div className="min-w-0">
                        <div className="flex items-center gap-1.5 min-w-0">
                          <span className="font-display font-bold text-base text-[#0A0A0C] truncate group-hover:underline">
                            {post.authorHandle}
                          </span>
                          <span className="text-sm text-zinc-400">·</span>
                          <span className="text-sm text-zinc-500 font-mono-nums whitespace-nowrap">
                            {formatRelativeTime(post.createdAtMs)}
                          </span>
                        </div>
                        <p className="text-xs font-medium text-zinc-500 truncate">{post.gameTag}</p>
                      </div>
                    </button>

                    <div className="flex items-center gap-1 shrink-0">
                      {post.authorId && post.authorId !== currentUserId && !post.isStarter && (
                        <button
                          type="button"
                          disabled={followBusyUid === post.authorId}
                          onClick={() =>
                            void handleToggleFollow({
                              uid: post.authorId,
                              displayName: post.authorName,
                              handle: post.authorHandle,
                              avatarUrl: post.authorAvatar,
                            })
                          }
                          className={`min-h-[32px] px-3 rounded-full text-xs font-bold transition-colors disabled:opacity-50 ${
                            isFollowingAuthor
                              ? 'bg-zinc-100 text-[#0A0A0C] hover:bg-zinc-200'
                              : 'bg-[#0A0A0C] text-white hover:bg-zinc-800'
                          }`}
                        >
                          {isFollowingAuthor
                            ? 'Following'
                            : isFollowerAuthor
                              ? 'Follow Back'
                              : 'Follow'}
                        </button>
                      )}

                      <button
                        type="button"
                        onClick={() => setMenuPost(post)}
                        aria-label="Post options"
                        className="min-h-[44px] min-w-[40px] -mr-2 flex items-center justify-center rounded-full text-zinc-500 hover:text-[#0A0A0C] hover:bg-black/5 transition-colors shrink-0"
                      >
                        <MoreHorizontal className="w-5 h-5" />
                      </button>
                    </div>
                  </div>

                  {/* IG Edge-to-Edge Media / Thought Canvas */}
                  {post.type === 'image' && post.mediaUrl ? (
                    <div
                      onDoubleClick={() => handleDoubleTap(post)}
                      className="relative bg-zinc-100 aspect-[4/4] sm:aspect-[4/3.6] overflow-hidden cursor-pointer select-none"
                    >
                      <img
                        src={optimizeMediaDeliveryUrl(post.mediaUrl, 'image')}
                        alt={`${post.authorHandle} post`}
                        referrerPolicy="no-referrer"
                        className="w-full h-full object-cover"
                      />
                      <AnimatePresence>
                        {doubleTapHeartId === post.id && (
                          <motion.div
                            initial={{ scale: 0.4, opacity: 0 }}
                            animate={{ scale: 1.1, opacity: 1 }}
                            exit={{ scale: 1.3, opacity: 0 }}
                            transition={{ duration: 0.25 }}
                            className="absolute inset-0 flex items-center justify-center pointer-events-none"
                          >
                            <Heart
                              className="w-20 h-20 text-white drop-shadow-[0_6px_20px_rgba(0,0,0,0.45)]"
                              fill="currentColor"
                            />
                          </motion.div>
                        )}
                      </AnimatePresence>
                    </div>
                  ) : post.type === 'video' && (post.mediaUrl || (post.mediaChunkCount ?? 0) > 0) ? (
                    <div className="bg-[#0A0A0C] aspect-[4/5] sm:aspect-[4/4.2] max-h-[540px] w-full overflow-hidden">
                      <FeedVideoPlayer
                        postId={post.id}
                        mediaUrl={post.mediaUrl}
                        mediaChunkCount={post.mediaChunkCount}
                        className="w-full h-full object-cover"
                      />
                    </div>
                  ) : (
                    (() => {
                      const tTheme = getThoughtTheme(post.thoughtBg);
                      return (
                        <div
                          onDoubleClick={() => handleDoubleTap(post)}
                          className={`relative ${tTheme.cardClass} ${tTheme.textClass} px-6 py-11 cursor-pointer select-none`}
                        >
                          <p className="font-display text-xl sm:text-2xl font-semibold leading-snug whitespace-pre-wrap break-words [overflow-wrap:anywhere]">
                            {post.content}
                          </p>
                          <AnimatePresence>
                            {doubleTapHeartId === post.id && (
                              <motion.div
                                initial={{ scale: 0.4, opacity: 0 }}
                                animate={{ scale: 1.1, opacity: 1 }}
                                exit={{ scale: 1.3, opacity: 0 }}
                                className="absolute inset-0 flex items-center justify-center pointer-events-none"
                              >
                                <Heart className="w-16 h-16 text-white drop-shadow-lg" fill="currentColor" />
                              </motion.div>
                            )}
                          </AnimatePresence>
                        </div>
                      );
                    })()
                  )}

                  {/* IG Action Row with Counts Beside Icons */}
                  <div className="px-3 pt-2 pb-1.5 flex items-center justify-between">
                    <div className="flex items-center gap-2">
                      <button
                        type="button"
                        onClick={() => void handleToggleLike(post)}
                        disabled={likeBusyId === post.id}
                        aria-label={isLiked ? 'Unlike post' : 'Like post'}
                        className="min-h-[44px] px-2.5 flex items-center gap-1.5 rounded-full hover:bg-black/5 transition-colors"
                      >
                        <Heart
                          className="w-6 h-6 text-[#0A0A0C] transition-transform active:scale-90"
                          fill={isLiked ? 'currentColor' : 'none'}
                          strokeWidth={1.9}
                        />
                        <span className="text-sm font-bold text-[#0A0A0C] font-mono-nums">
                          {formatCompactNumber(displayLikes)}
                        </span>
                      </button>

                      <button
                        type="button"
                        onClick={() => setActiveCommentPost(post)}
                        aria-label="Open comments"
                        className="min-h-[44px] px-2.5 flex items-center gap-1.5 rounded-full hover:bg-black/5 transition-colors"
                      >
                        <MessageCircle className="w-6 h-6 text-[#0A0A0C]" strokeWidth={1.9} />
                        <span className="text-sm font-bold text-[#0A0A0C] font-mono-nums">
                          {formatCompactNumber(post.commentCount)}
                        </span>
                      </button>
                    </div>

                    <button
                      type="button"
                      onClick={() => void toggleSave(post.id)}
                      aria-label={isSaved ? 'Remove bookmark' : 'Save post'}
                      className="min-h-[44px] min-w-[44px] flex items-center justify-center rounded-full hover:bg-black/5 transition-colors"
                    >
                      <Bookmark
                        className="w-6 h-6 text-[#0A0A0C]"
                        fill={isSaved ? 'currentColor' : 'none'}
                        strokeWidth={1.9}
                      />
                    </button>
                  </div>

                  {/* Inline Caption (tappable creator handle) */}
                  {post.type !== 'thought' && (
                    <div className="px-4 pb-4">
                      <p className="text-[15.5px] text-[#0A0A0C] leading-relaxed break-words [overflow-wrap:anywhere]">
                        <button
                          type="button"
                          onClick={() => void handleOpenCreatorProfile(post)}
                          className="font-bold mr-2 hover:underline text-left"
                        >
                          {post.authorHandle}
                        </button>
                        <span>{post.content}</span>
                      </p>
                    </div>
                  )}
                </article>
              );
            })
          )}
        </div>
      </div>

      {/* Desktop Side Rail */}
      <aside className="hidden lg:block lg:col-span-5 space-y-4">
        <div className="sticky top-20 space-y-4 max-w-sm">
          <div className="glass-surface rounded-3xl p-6 space-y-3.5">
            <h2 className="font-display text-lg font-bold text-[#0A0A0C]">
              Post to Kodax Feed
            </h2>
            <p className="text-base text-zinc-600 leading-relaxed">
              Share setup shots, HD highlight clips, or match thoughts with your squad.
            </p>
            <button
              type="button"
              onClick={() => {
                if (!currentUserId) {
                  onRequireAuth();
                  return;
                }
                setComposerOpen(true);
              }}
              className="w-full min-h-[46px] rounded-full bg-[#0A0A0C] text-white text-base font-semibold hover:bg-zinc-800 transition-colors"
            >
              Create Post
            </button>
          </div>

          <div className="glass-surface rounded-3xl p-6 space-y-2.5">
            <div className="flex items-center justify-between">
              <h3 className="font-display text-base font-bold text-[#0A0A0C]">
                Live Broadcasts
              </h3>
              <button
                type="button"
                onClick={() => onNavigateLive()}
                className="text-sm font-semibold text-[#0A0A0C] hover:underline"
              >
                Watch Live
              </button>
            </div>
            <p className="text-sm text-zinc-500 leading-relaxed">
              Full-screen real-time broadcasts with live commenting and viewer counts.
            </p>
          </div>
        </div>
      </aside>

      {/* Full-Screen Post Composer Page (Silent Instant Publishing) */}
      <AnimatePresence>
        {composerOpen && (
          <motion.div
            initial={{ opacity: 0, y: 24 }}
            animate={{ opacity: 1, y: 0 }}
            exit={{ opacity: 0, y: 24 }}
            transition={{ duration: 0.18, ease: [0.16, 1, 0.3, 1] }}
            className="fixed inset-0 z-50 bg-white flex flex-col w-full h-dvh overflow-hidden pt-[env(safe-area-inset-top)] pb-[env(safe-area-inset-bottom)]"
          >
            {/* Full-Screen Sticky Top Bar */}
            <div className="h-14 px-4 border-b border-black/10 bg-white/95 backdrop-blur-xl flex items-center justify-between gap-3 shrink-0">
              <button
                type="button"
                onClick={() => {
                  clearMediaDraft(true);
                  setComposerOpen(false);
                }}
                aria-label="Close posting page"
                className="min-h-[44px] min-w-[44px] -ml-2 flex items-center justify-center rounded-full hover:bg-black/5 text-[#0A0A0C]"
              >
                <X className="w-5 h-5" />
              </button>

              <h2 className="font-display text-lg font-bold text-[#0A0A0C]">
                Create Post
              </h2>

              <button
                type="button"
                onClick={() => {
                  const formEl = document.getElementById(
                    'kodax-fullscreen-post-form'
                  ) as HTMLFormElement | null;
                  formEl?.requestSubmit();
                }}
                className="min-h-[40px] px-5 rounded-full bg-[#0A0A0C] text-white text-sm font-bold hover:bg-zinc-800 transition-colors whitespace-nowrap"
              >
                Share
              </button>
            </div>

            {/* Full-Screen Scrollable Content */}
            <form
              id="kodax-fullscreen-post-form"
              onSubmit={handleCreatePost}
              className="flex-1 overflow-y-auto px-4 sm:px-6 py-5"
            >
              <div className="max-w-2xl mx-auto space-y-5 pb-12">
                {/* Post Type Switcher */}
                <div className="grid grid-cols-3 gap-1.5 p-1 bg-zinc-100 rounded-2xl">
                  {(
                    [
                      { id: 'image', label: 'Photo', icon: ImageIcon },
                      { id: 'video', label: 'Video', icon: Film },
                      { id: 'thought', label: 'Thought', icon: Type },
                    ] as { id: PostType; label: string; icon: typeof Type }[]
                  ).map((item) => {
                    const Icon = item.icon;
                    const active = postType === item.id;
                    return (
                      <button
                        key={item.id}
                        type="button"
                        onClick={() => {
                          setPostType(item.id);
                          clearMediaDraft(true);
                          setComposerError(null);
                        }}
                        className={`min-h-[46px] rounded-xl text-sm font-semibold flex items-center justify-center gap-2 transition-colors ${
                          active
                            ? 'bg-[#0A0A0C] text-white shadow-sm'
                            : 'text-zinc-600 hover:text-[#0A0A0C]'
                        }`}
                      >
                        <Icon className="w-4 h-4" />
                        <span>{item.label}</span>
                      </button>
                    );
                  })}
                </div>

                {/* Game Tag Selector */}
                <div className="space-y-2">
                  <label className="block text-sm font-semibold text-zinc-600">
                    Game Tag
                  </label>
                  <div className="flex items-center gap-2 overflow-x-auto no-scrollbar pb-1">
                    {GAME_TAGS.map((tag) => (
                      <button
                        key={tag}
                        type="button"
                        onClick={() => setGameTag(tag)}
                        className={`min-h-[40px] px-4 rounded-full text-sm font-medium whitespace-nowrap shrink-0 transition-colors border ${
                          gameTag === tag
                            ? 'bg-[#0A0A0C] text-white border-[#0A0A0C]'
                            : 'bg-white text-zinc-700 border-black/10 hover:border-black/25'
                        }`}
                      >
                        {tag}
                      </button>
                    ))}
                  </div>
                </div>

                {/* Caption / Thought Area */}
                <div>
                  {postType === 'thought' ? (
                    <div className="space-y-3">
                      <div
                        className={`rounded-3xl p-5 transition-colors ${getThoughtTheme(thoughtBg).cardClass} ${getThoughtTheme(thoughtBg).textClass}`}
                      >
                        <textarea
                          rows={4}
                          value={content}
                          onChange={(e) => setContent(e.target.value)}
                          maxLength={VALIDATION_LIMITS.POST_CONTENT_MAX}
                          placeholder="Share your gaming thoughts, loadout tips, or match calls..."
                          className="w-full bg-transparent font-display text-xl font-semibold text-white placeholder:text-white/50 focus:outline-none resize-none"
                        />
                      </div>

                      <div className="flex items-center justify-between gap-2">
                        <div className="flex items-center gap-2 overflow-x-auto no-scrollbar py-1">
                          {THOUGHT_THEMES.map((theme) => {
                            const active = thoughtBg === theme.id;
                            return (
                              <button
                                key={theme.id}
                                type="button"
                                onClick={() => setThoughtBg(theme.id)}
                                aria-label={`Background ${theme.label}`}
                                title={theme.label}
                                style={{ backgroundColor: theme.swatchHex }}
                                className={`w-9 h-9 rounded-full shrink-0 transition-transform border-2 ${
                                  active
                                    ? 'border-[#0A0A0C] ring-2 ring-[#0A0A0C] ring-offset-2 scale-105'
                                    : 'border-black/15 hover:scale-105'
                                }`}
                              />
                            );
                          })}
                        </div>
                        <span className="text-xs font-mono-nums text-zinc-500 shrink-0">
                          {content.length}/{VALIDATION_LIMITS.POST_CONTENT_MAX}
                        </span>
                      </div>
                    </div>
                  ) : (
                    <>
                      <textarea
                        rows={4}
                        value={content}
                        onChange={(e) => setContent(e.target.value)}
                        maxLength={VALIDATION_LIMITS.POST_CONTENT_MAX}
                        placeholder="Write a caption for your clip or screenshot..."
                        className="w-full rounded-2xl bg-zinc-50 border border-black/10 p-4 text-base text-[#0A0A0C] placeholder:text-zinc-400 focus:outline-none focus:ring-2 focus:ring-[#0A0A0C]"
                      />
                      <div className="mt-1 text-right text-xs font-mono-nums text-zinc-500">
                        {content.length}/{VALIDATION_LIMITS.POST_CONTENT_MAX}
                      </div>
                    </>
                  )}
                </div>

                {/* Photo Picker + Crop Tool (no upload progress shown) */}
                {postType === 'image' && (
                  <div className="space-y-3">
                    <input
                      ref={fileInputRef}
                      type="file"
                      accept="image/*"
                      onChange={(e) => handleGalleryUpload(e, 'image')}
                      className="hidden"
                    />
                    <button
                      type="button"
                      onClick={() => fileInputRef.current?.click()}
                      className="w-full min-h-[116px] rounded-2xl border-2 border-dashed border-black/15 bg-zinc-50 hover:bg-zinc-100 flex flex-col items-center justify-center gap-2 text-[#0A0A0C] transition-colors p-4"
                    >
                      <Upload className="w-6 h-6" />
                      <span className="text-base font-semibold">
                        Choose Photo from Gallery
                      </span>
                      <span className="text-sm text-zinc-500">
                        PNG, JPG, WEBP up to 20 MB
                      </span>
                    </button>

                    {(localPreviewUrl || mediaUrl) && (
                      <div className="relative rounded-2xl overflow-hidden bg-zinc-100 border border-black/10">
                        <img
                          src={localPreviewUrl || mediaUrl}
                          alt="Preview"
                          className="w-full max-h-[380px] object-contain mx-auto"
                        />
                        <div className="absolute top-3 right-3 flex items-center gap-2">
                          <button
                            type="button"
                            onClick={() => setEditorMode('image')}
                            className="min-h-[38px] px-3.5 rounded-full bg-black/80 hover:bg-black text-white text-xs font-bold flex items-center gap-1.5 backdrop-blur-md"
                          >
                            <Crop className="w-3.5 h-3.5" />
                            <span>Crop</span>
                          </button>
                          <button
                            type="button"
                            onClick={() => clearMediaDraft(true)}
                            aria-label="Remove image"
                            className="w-9 h-9 rounded-full bg-black/80 hover:bg-black text-white flex items-center justify-center"
                          >
                            <X className="w-4 h-4" />
                          </button>
                        </div>
                      </div>
                    )}

                    <input
                      type="url"
                      value={mediaUrl}
                      onChange={(e) => {
                        clearMediaDraft(true);
                        setMediaUrl(e.target.value);
                      }}
                      placeholder="Or paste an image URL"
                      className="w-full min-h-[46px] rounded-2xl bg-zinc-50 border border-black/10 px-4 text-sm text-[#0A0A0C] placeholder:text-zinc-400 focus:outline-none focus:ring-2 focus:ring-[#0A0A0C]"
                    />
                  </div>
                )}

                {/* Video Picker + Trim Tool (no upload progress shown) */}
                {postType === 'video' && (
                  <div className="space-y-3">
                    <input
                      ref={videoInputRef}
                      type="file"
                      accept="video/*"
                      onChange={(e) => handleGalleryUpload(e, 'video')}
                      className="hidden"
                    />
                    <button
                      type="button"
                      onClick={() => videoInputRef.current?.click()}
                      className="w-full min-h-[120px] rounded-2xl border-2 border-dashed border-black/15 bg-zinc-50 hover:bg-zinc-100 flex flex-col items-center justify-center gap-2 text-[#0A0A0C] transition-colors p-4"
                    >
                      <Film className="w-6 h-6" />
                      <span className="text-base font-semibold">
                        Choose Video from Gallery
                      </span>
                      <span className="text-sm text-zinc-500">
                        MP4, MOV, WebM up to 100 MB
                      </span>
                    </button>

                    {(localPreviewUrl || mediaUrl) && (
                      <div className="relative rounded-2xl overflow-hidden bg-black border border-black/10">
                        <video
                          src={
                            videoTrim
                              ? applyVideoTrimToUrl(
                                  localPreviewUrl || mediaUrl,
                                  videoTrim.start,
                                  videoTrim.end
                                )
                              : localPreviewUrl || mediaUrl
                          }
                          controls
                          playsInline
                          className="w-full max-h-[380px] object-contain"
                        />
                        <div className="absolute top-3 right-3 flex items-center gap-2">
                          <button
                            type="button"
                            onClick={() => setEditorMode('video')}
                            className="min-h-[38px] px-3.5 rounded-full bg-black/80 hover:bg-black text-white text-xs font-bold flex items-center gap-1.5 backdrop-blur-md"
                          >
                            <Scissors className="w-3.5 h-3.5" />
                            <span>
                              {videoTrim
                                ? `Trim (${videoTrim.start.toFixed(0)}s–${videoTrim.end.toFixed(0)}s)`
                                : 'Trim'}
                            </span>
                          </button>
                          <button
                            type="button"
                            onClick={() => clearMediaDraft(true)}
                            aria-label="Remove video"
                            className="w-9 h-9 rounded-full bg-black/80 hover:bg-black text-white flex items-center justify-center"
                          >
                            <X className="w-4 h-4" />
                          </button>
                        </div>
                        {selectedFileName && (
                          <div className="px-4 py-2.5 bg-zinc-950 text-zinc-200 text-xs flex items-center justify-between gap-3">
                            <span className="truncate">{selectedFileName}</span>
                            <span className="font-mono-nums shrink-0">
                              {(selectedFileSize / (1024 * 1024)).toFixed(1)} MB
                            </span>
                          </div>
                        )}
                      </div>
                    )}

                    <input
                      type="url"
                      value={mediaUrl}
                      onChange={(e) => {
                        clearMediaDraft(true);
                        setMediaUrl(e.target.value);
                      }}
                      placeholder="Or paste direct MP4 / WebM video URL"
                      className="w-full min-h-[46px] rounded-2xl bg-zinc-50 border border-black/10 px-4 text-sm text-[#0A0A0C] placeholder:text-zinc-400 focus:outline-none focus:ring-2 focus:ring-[#0A0A0C]"
                    />
                  </div>
                )}

                {composerError && (
                  <p className="text-sm text-red-600 font-medium bg-red-50 border border-red-200 rounded-xl px-4 py-2.5">
                    {composerError}
                  </p>
                )}

                <button
                  type="submit"
                  className="w-full min-h-[52px] rounded-full bg-[#0A0A0C] text-white text-base font-bold hover:bg-zinc-800 transition-colors"
                >
                  Share Post
                </button>
              </div>
            </form>
          </motion.div>
        )}
      </AnimatePresence>

      {/* Post Three-Dots Options Sheet */}
      <AnimatePresence>
        {menuPost && (
          <motion.div
            initial={{ opacity: 0 }}
            animate={{ opacity: 1 }}
            exit={{ opacity: 0 }}
            onClick={() => setMenuPost(null)}
            className="fixed inset-0 z-50 bg-black/45 backdrop-blur-sm flex items-end sm:items-center justify-center p-0 sm:p-4"
          >
            <motion.div
              initial={{ y: 40, opacity: 0 }}
              animate={{ y: 0, opacity: 1 }}
              exit={{ y: 40, opacity: 0 }}
              transition={{ duration: 0.16, ease: [0.16, 1, 0.3, 1] }}
              onClick={(e) => e.stopPropagation()}
              className="w-full sm:max-w-sm bg-white rounded-t-3xl sm:rounded-3xl p-4 pb-6 space-y-1.5 shadow-2xl"
            >
              <div className="w-10 h-1.5 bg-zinc-300 rounded-full mx-auto mb-2 sm:hidden" />

              <button
                type="button"
                onClick={() => {
                  const target = menuPost;
                  setMenuPost(null);
                  void toggleSave(target.id);
                }}
                className="w-full min-h-[48px] px-4 rounded-2xl flex items-center gap-3 text-left text-sm font-semibold text-[#0A0A0C] hover:bg-zinc-100 transition-colors"
              >
                <Bookmark
                  className="w-4 h-4"
                  fill={savedIds.has(menuPost.id) ? 'currentColor' : 'none'}
                />
                <span>{savedIds.has(menuPost.id) ? 'Remove from Saved' : 'Save Post'}</span>
              </button>

              {menuPost.authorId !== currentUserId && !menuPost.isStarter && (
                <button
                  type="button"
                  onClick={() => {
                    const target = menuPost;
                    setMenuPost(null);
                    void handleDirectChatCheck({
                      uid: target.authorId,
                      displayName: target.authorName,
                      handle: target.authorHandle,
                      avatarUrl: target.authorAvatar,
                      favoriteGame: target.gameTag,
                    });
                  }}
                  className="w-full min-h-[48px] px-4 rounded-2xl flex items-center gap-3 text-left text-sm font-semibold text-[#0A0A0C] hover:bg-zinc-100 transition-colors"
                >
                  <MessageCircle className="w-4 h-4" />
                  <span>Message @{menuPost.authorHandle}</span>
                </button>
              )}

              <button
                type="button"
                onClick={() => {
                  const text = `${menuPost.authorHandle}: ${menuPost.content}`;
                  void navigator.clipboard?.writeText(text).catch(() => {});
                  setMenuPost(null);
                  showToast('Post text copied.');
                }}
                className="w-full min-h-[48px] px-4 rounded-2xl flex items-center gap-3 text-left text-sm font-semibold text-[#0A0A0C] hover:bg-zinc-100 transition-colors"
              >
                <Copy className="w-4 h-4" />
                <span>Copy Post Text</span>
              </button>

              <button
                type="button"
                onClick={() => hidePostFromFeed(menuPost.id, 'Post hidden from your feed.')}
                className="w-full min-h-[48px] px-4 rounded-2xl flex items-center gap-3 text-left text-sm font-semibold text-[#0A0A0C] hover:bg-zinc-100 transition-colors"
              >
                <EyeOff className="w-4 h-4" />
                <span>Not Interested</span>
              </button>

              <button
                type="button"
                onClick={() =>
                  hidePostFromFeed(menuPost.id, 'Reported and hidden from your feed.')
                }
                className="w-full min-h-[48px] px-4 rounded-2xl flex items-center gap-3 text-left text-sm font-semibold text-[#0A0A0C] hover:bg-zinc-100 transition-colors"
              >
                <Flag className="w-4 h-4" />
                <span>Report Post</span>
              </button>

              {currentUserId === menuPost.authorId && !menuPost.isStarter && (
                <button
                  type="button"
                  onClick={() => {
                    const target = menuPost;
                    setMenuPost(null);
                    setDeleteConfirmPost(target);
                  }}
                  className="w-full min-h-[48px] px-4 rounded-2xl flex items-center gap-3 text-left text-sm font-bold text-red-600 hover:bg-red-50 transition-colors"
                >
                  <Trash2 className="w-4 h-4" />
                  <span>Delete Post</span>
                </button>
              )}

              <button
                type="button"
                onClick={() => setMenuPost(null)}
                className="w-full min-h-[46px] mt-1 rounded-2xl bg-zinc-100 text-sm font-bold text-[#0A0A0C] hover:bg-zinc-200 transition-colors"
              >
                Cancel
              </button>
            </motion.div>
          </motion.div>
        )}
      </AnimatePresence>

      {/* Ask Again Before Deleting Post Confirmation Modal */}
      <AnimatePresence>
        {deleteConfirmPost && (
          <motion.div
            initial={{ opacity: 0 }}
            animate={{ opacity: 1 }}
            exit={{ opacity: 0 }}
            className="fixed inset-0 z-50 bg-black/50 backdrop-blur-sm flex items-center justify-center p-4"
          >
            <motion.div
              initial={{ scale: 0.95, opacity: 0 }}
              animate={{ scale: 1, opacity: 1 }}
              exit={{ scale: 0.95, opacity: 0 }}
              className="w-full max-w-sm bg-white rounded-3xl p-6 space-y-4 shadow-2xl border border-black/10"
            >
              <div className="space-y-1.5">
                <h2 className="font-display text-xl font-bold text-[#0A0A0C]">
                  Delete this post?
                </h2>
                <p className="text-sm text-zinc-600 leading-relaxed">
                  Are you sure you want to permanently delete this post? This action cannot be undone.
                </p>
              </div>

              <div className="flex items-center gap-2.5 pt-1">
                <button
                  type="button"
                  disabled={deletingBusy}
                  onClick={() => setDeleteConfirmPost(null)}
                  className="flex-1 min-h-[46px] rounded-full bg-zinc-100 hover:bg-zinc-200 text-sm font-bold text-[#0A0A0C] transition-colors"
                >
                  Keep Post
                </button>
                <button
                  type="button"
                  disabled={deletingBusy}
                  onClick={() => void handleConfirmDeletePost()}
                  className="flex-1 min-h-[46px] rounded-full bg-red-600 hover:bg-red-700 text-white text-sm font-bold disabled:opacity-50 transition-colors"
                >
                  {deletingBusy ? 'Deleting...' : 'Delete'}
                </button>
              </div>
            </motion.div>
          </motion.div>
        )}
      </AnimatePresence>

      {/* Creator Profile Modal (Opened when tapping Creator Name/Avatar on Home) */}
      <AnimatePresence>
        {creatorTarget && (
          <motion.div
            initial={{ opacity: 0 }}
            animate={{ opacity: 1 }}
            exit={{ opacity: 0 }}
            className="fixed inset-0 z-50 bg-black/55 backdrop-blur-sm flex items-end sm:items-center justify-center p-0 sm:p-4"
          >
            <motion.div
              initial={{ y: 40, opacity: 0 }}
              animate={{ y: 0, opacity: 1 }}
              exit={{ y: 40, opacity: 0 }}
              transition={{ duration: 0.18, ease: [0.16, 1, 0.3, 1] }}
              className="w-full sm:max-w-md max-h-[86dvh] flex flex-col bg-white rounded-t-3xl sm:rounded-3xl overflow-hidden shadow-2xl"
            >
              {creatorTarget.coverUrl ? (
                <div className="relative h-28 w-full bg-zinc-100 shrink-0 overflow-hidden">
                  <button
                    type="button"
                    onClick={() =>
                      setCreatorImageLightbox({
                        url: creatorTarget.coverUrl!,
                        label: `${creatorTarget.displayName} cover`,
                      })
                    }
                    aria-label="View creator cover fullscreen"
                    className="w-full h-full block cursor-zoom-in"
                  >
                    <img
                      src={creatorTarget.coverUrl}
                      alt={`${creatorTarget.displayName} cover`}
                      referrerPolicy="no-referrer"
                      className="w-full h-full object-cover"
                    />
                  </button>
                  <button
                    type="button"
                    onClick={() => setCreatorTarget(null)}
                    aria-label="Close creator profile"
                    className="absolute top-3 right-3 w-10 h-10 rounded-full bg-black/50 text-white flex items-center justify-center hover:bg-black/75 transition-colors z-10"
                  >
                    <X className="w-5 h-5" />
                  </button>
                </div>
              ) : (
                <div className="flex items-center justify-end px-4 pt-3 shrink-0">
                  <button
                    type="button"
                    onClick={() => setCreatorTarget(null)}
                    aria-label="Close creator profile"
                    className="w-10 h-10 rounded-full bg-zinc-100 text-[#0A0A0C] flex items-center justify-center hover:bg-zinc-200 transition-colors"
                  >
                    <X className="w-5 h-5" />
                  </button>
                </div>
              )}

              <div className="flex-1 overflow-y-auto px-5 pb-6 no-scrollbar">
                <div
                  className={`relative flex flex-col items-center text-center space-y-2.5 ${
                    creatorTarget.coverUrl ? '-mt-10' : 'pt-1'
                  }`}
                >
                  {creatorTarget.avatarUrl ? (
                    <button
                      type="button"
                      onClick={() =>
                        setCreatorImageLightbox({
                          url: creatorTarget.avatarUrl!,
                          label: creatorTarget.displayName,
                        })
                      }
                      aria-label="View creator profile picture fullscreen"
                      className="w-20 h-20 rounded-full bg-[#0A0A0C] text-white border-4 border-white flex items-center justify-center text-xl font-display font-bold overflow-hidden shadow-md cursor-zoom-in"
                    >
                      <img
                        src={creatorTarget.avatarUrl}
                        alt={creatorTarget.displayName}
                        referrerPolicy="no-referrer"
                        className="w-full h-full object-cover"
                      />
                    </button>
                  ) : (
                    <div className="w-20 h-20 rounded-full bg-[#0A0A0C] text-white border-4 border-white flex items-center justify-center text-xl font-display font-bold overflow-hidden shadow-md">
                      {creatorTarget.displayName.slice(0, 2).toUpperCase()}
                    </div>
                  )}

                  <div>
                    <div className="flex items-center justify-center gap-1.5">
                      <h2 className="font-display text-xl font-bold text-[#0A0A0C]">
                        {creatorTarget.displayName}
                      </h2>
                      {followingIds.has(creatorTarget.uid) &&
                        followerIds.has(creatorTarget.uid) && (
                          <span className="px-2 py-0.5 rounded-full bg-emerald-100 text-emerald-800 text-[10px] font-bold">
                            Mutual
                          </span>
                        )}
                    </div>
                    <p className="text-sm text-zinc-500">@{creatorTarget.handle}</p>
                  </div>

                  {!creatorTarget.isStarter &&
                    typeof creatorTarget.followerCount === 'number' && (
                      <div className="flex items-center justify-center gap-5 text-xs font-semibold text-zinc-600">
                        <span>
                          <strong className="text-[#0A0A0C] font-mono-nums">
                            {formatCompactNumber(creatorTarget.followerCount)}
                          </strong>{' '}
                          Followers
                        </span>
                        <span>
                          <strong className="text-[#0A0A0C] font-mono-nums">
                            {formatCompactNumber(creatorTarget.followingCount || 0)}
                          </strong>{' '}
                          Following
                        </span>
                      </div>
                    )}

                  {creatorTarget.bio && (
                    <p className="text-sm text-zinc-700 leading-relaxed max-w-sm">
                      {creatorTarget.bio}
                    </p>
                  )}

                  <div className="flex flex-wrap items-center justify-center gap-1.5 pt-0.5">
                    {creatorTarget.favoriteGame && (
                      <span className="inline-flex items-center gap-1 px-3 py-1 rounded-full bg-zinc-100 text-xs font-semibold text-[#0A0A0C]">
                        <Gamepad2 className="w-3.5 h-3.5" />
                        {creatorTarget.favoriteGame}
                      </span>
                    )}
                    {creatorTarget.experienceLevel && (
                      <span className="inline-flex items-center gap-1 px-3 py-1 rounded-full bg-zinc-100 text-xs font-semibold text-[#0A0A0C]">
                        <Award className="w-3.5 h-3.5" />
                        {creatorTarget.experienceLevel}
                      </span>
                    )}
                    {creatorTarget.region && (
                      <span className="inline-flex items-center gap-1 px-3 py-1 rounded-full bg-zinc-100 text-xs font-semibold text-[#0A0A0C]">
                        <MapPin className="w-3.5 h-3.5" />
                        {creatorTarget.region}
                      </span>
                    )}
                  </div>

                  {!creatorTarget.isStarter &&
                    creatorTarget.uid &&
                    creatorTarget.uid !== currentUserId && (() => {
                      const isFollowingCreator = followingIds.has(creatorTarget.uid);
                      const isFollowerCreator = followerIds.has(creatorTarget.uid);
                      const isMutual = isFollowingCreator && isFollowerCreator;
                      const dmRestricted = !canStartDirectMessage(
                        creatorTarget.dmPrivacy,
                        isMutual
                      );

                      return (
                        <div className="w-full space-y-2 pt-1">
                          <div className="grid grid-cols-2 gap-2">
                            <button
                              type="button"
                              disabled={followBusyUid === creatorTarget.uid}
                              onClick={() => void handleToggleFollow(creatorTarget)}
                              className={`min-h-[44px] rounded-full text-sm font-bold flex items-center justify-center gap-1.5 transition-colors disabled:opacity-50 ${
                                isFollowingCreator
                                  ? 'bg-zinc-100 hover:bg-zinc-200 text-[#0A0A0C]'
                                  : 'bg-[#0A0A0C] hover:bg-zinc-800 text-white'
                              }`}
                            >
                              {isFollowingCreator ? (
                                <>
                                  <UserCheck className="w-4 h-4" />
                                  <span>Following</span>
                                </>
                              ) : (
                                <>
                                  <UserPlus className="w-4 h-4" />
                                  <span>{isFollowerCreator ? 'Follow Back' : 'Follow'}</span>
                                </>
                              )}
                            </button>

                            <button
                              type="button"
                              onClick={() => {
                                void handleDirectChatCheck(creatorTarget).then((ok) => {
                                  if (ok) setCreatorTarget(null);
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
                          </div>

                          {dmRestricted && (
                            <p className="text-[11px] text-zinc-500 flex items-center justify-center gap-1">
                              <Users className="w-3 h-3" />
                              <span>Mutual follows required to DM @{creatorTarget.handle}</span>
                            </p>
                          )}
                        </div>
                      );
                    })()}
                </div>

                <div className="space-y-2.5 pt-5 mt-5 border-t border-black/10">
                  <p className="text-xs font-bold text-zinc-500 uppercase tracking-wider">
                    Posts ({creatorPosts.length})
                  </p>
                  {creatorPosts.length === 0 ? (
                    <p className="text-sm text-zinc-500 py-4 text-center">
                      No public posts in the feed yet.
                    </p>
                  ) : (
                    <div className="grid grid-cols-3 gap-1.5">
                      {creatorPosts.slice(0, 9).map((post) => {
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

      {/* Full-Page Comments View */}
      <AnimatePresence>
        {activeCommentPost && (
          <motion.div
            initial={{ opacity: 0, y: 24 }}
            animate={{ opacity: 1, y: 0 }}
            exit={{ opacity: 0, y: 24 }}
            transition={{ duration: 0.18, ease: [0.16, 1, 0.3, 1] }}
            className="fixed inset-0 z-50 bg-white flex flex-col w-full h-dvh overflow-hidden pt-[env(safe-area-inset-top)] pb-[env(safe-area-inset-bottom)]"
          >
            {/* Sticky Full-Page Header */}
            <div className="h-14 px-4 border-b border-black/10 bg-white/95 backdrop-blur-xl flex items-center justify-between gap-3 shrink-0">
              <div className="flex items-center gap-2 min-w-0">
                <button
                  type="button"
                  onClick={() => setActiveCommentPost(null)}
                  aria-label="Back from comments"
                  className="min-h-[44px] min-w-[44px] -ml-2 flex items-center justify-center rounded-full hover:bg-black/5 text-[#0A0A0C] shrink-0"
                >
                  <ArrowLeft className="w-5 h-5" />
                </button>
                <div className="min-w-0">
                  <h2 className="font-display text-lg font-bold text-[#0A0A0C] truncate">
                    Comments
                  </h2>
                  <p className="text-xs text-zinc-500 truncate">
                    @{activeCommentPost.authorHandle} · {activeCommentPost.gameTag}
                  </p>
                </div>
              </div>

              <span className="text-xs font-bold text-zinc-500 font-mono-nums shrink-0">
                {formatCompactNumber(activeCommentPost.commentCount)}
              </span>
            </div>

            {/* Post Summary Strip */}
            <div className="px-4 py-3 bg-zinc-50 border-b border-black/5 shrink-0">
              <div className="max-w-2xl mx-auto">
                <p className="text-sm text-[#0A0A0C] line-clamp-2 leading-snug">
                  <span className="font-bold mr-1.5">@{activeCommentPost.authorHandle}</span>
                  <span>{activeCommentPost.content}</span>
                </p>
              </div>
            </div>

            {/* Full-Height Scrollable Comments Thread */}
            <div className="flex-1 overflow-y-auto px-4 py-4 no-scrollbar">
              <div className="max-w-2xl mx-auto space-y-4">
                {activeCommentPost.isStarter ? (
                  <p className="text-sm text-zinc-500 text-center py-10">
                    Sign in and share your first post to start live comment threads.
                  </p>
                ) : comments.length === 0 ? (
                  <p className="text-sm text-zinc-500 text-center py-10">
                    No comments yet. Be the first gamer to reply.
                  </p>
                ) : (
                  (() => {
                    const commentIdSet = new Set(comments.map((c) => c.id));
                    const repliesByParent = new Map<string, PostComment[]>();
                    const topLevel: PostComment[] = [];

                    comments.forEach((c) => {
                      if (c.parentCommentId && commentIdSet.has(c.parentCommentId)) {
                        const existing = repliesByParent.get(c.parentCommentId) || [];
                        existing.push(c);
                        repliesByParent.set(c.parentCommentId, existing);
                      } else {
                        topLevel.push(c);
                      }
                    });

                    const triggerReply = (target: PostComment) => {
                      if (!currentUserId) {
                        onRequireAuth();
                        return;
                      }
                      setReplyToComment(target);
                      window.setTimeout(() => {
                        commentInputRef.current?.focus();
                      }, 40);
                    };

                    const renderCommentRow = (comment: PostComment, isReply = false) => (
                      <div key={comment.id} className="flex items-start gap-2.5">
                        <div
                          className={`${
                            isReply ? 'w-8 h-8' : 'w-10 h-10'
                          } rounded-full bg-[#0A0A0C] text-white flex items-center justify-center text-xs font-bold shrink-0 overflow-hidden`}
                        >
                          {comment.authorAvatar ? (
                            <img
                              src={comment.authorAvatar}
                              alt={comment.authorName}
                              referrerPolicy="no-referrer"
                              className="w-full h-full object-cover"
                            />
                          ) : (
                            comment.authorName.slice(0, 2).toUpperCase()
                          )}
                        </div>
                        <div className="flex-1 min-w-0">
                          <div className="flex items-center gap-1.5 text-sm">
                            <span className="font-bold text-[#0A0A0C] truncate">
                              @{comment.authorHandle}
                            </span>
                            <span className="text-zinc-400">·</span>
                            <span className="text-zinc-500 font-mono-nums text-xs shrink-0">
                              {formatRelativeTime(comment.createdAtMs)}
                            </span>
                          </div>
                          {comment.replyToAuthorHandle && (
                            <p className="text-xs text-zinc-500 mt-0.5 flex items-center gap-1">
                              <CornerDownRight className="w-3 h-3 shrink-0" />
                              <span className="truncate">
                                Replying to @{comment.replyToAuthorHandle}
                              </span>
                            </p>
                          )}
                          <p className="text-[15px] text-[#0A0A0C] mt-0.5 leading-snug break-words">
                            {comment.text}
                          </p>
                          <div className="mt-1 flex items-center gap-3">
                            <button
                              type="button"
                              onClick={() => triggerReply(comment)}
                              className="text-xs font-semibold text-zinc-500 hover:text-[#0A0A0C] py-0.5 transition-colors"
                            >
                              Reply
                            </button>
                          </div>
                        </div>
                      </div>
                    );

                    return topLevel.map((comment) => {
                      const nestedReplies = repliesByParent.get(comment.id) || [];
                      return (
                        <div key={comment.id} className="space-y-3">
                          {renderCommentRow(comment, false)}
                          {nestedReplies.length > 0 && (
                            <div className="ml-11 pl-3 border-l-2 border-zinc-200 space-y-3">
                              {nestedReplies.map((reply) => renderCommentRow(reply, true))}
                            </div>
                          )}
                        </div>
                      );
                    });
                  })()
                )}
              </div>
            </div>

            {/* Sticky Bottom Comment Input */}
            {!activeCommentPost.isStarter && (
              <form
                onSubmit={handleAddComment}
                className="px-4 py-3 pb-[max(0.75rem,env(safe-area-inset-bottom))] border-t border-black/10 bg-white shrink-0"
              >
                <div className="max-w-2xl mx-auto space-y-2">
                  {replyToComment && (
                    <div className="flex items-center justify-between gap-2 px-3 py-1.5 rounded-xl bg-zinc-100 text-xs">
                      <div className="min-w-0 flex items-center gap-1.5 text-zinc-700">
                        <CornerDownRight className="w-3.5 h-3.5 text-zinc-500 shrink-0" />
                        <span className="font-semibold text-[#0A0A0C] shrink-0">
                          Replying to @{replyToComment.authorHandle}
                        </span>
                        <span className="text-zinc-500 truncate">{replyToComment.text}</span>
                      </div>
                      <button
                        type="button"
                        onClick={() => setReplyToComment(null)}
                        aria-label="Cancel reply"
                        className="w-6 h-6 rounded-full hover:bg-black/10 flex items-center justify-center text-zinc-600 shrink-0"
                      >
                        <X className="w-3.5 h-3.5" />
                      </button>
                    </div>
                  )}
                  <div className="flex items-center gap-2">
                    <input
                      ref={commentInputRef}
                      type="text"
                      value={commentText}
                      onChange={(e) => setCommentText(e.target.value)}
                      maxLength={VALIDATION_LIMITS.COMMENT_TEXT_MAX}
                      placeholder={
                        !currentUserId
                          ? 'Sign in to comment'
                          : replyToComment
                            ? `Reply to @${replyToComment.authorHandle}...`
                            : 'Add a comment...'
                      }
                      className="flex-1 min-h-[46px] rounded-full bg-zinc-100 px-4 text-base text-[#0A0A0C] placeholder:text-zinc-400 focus:outline-none focus:ring-2 focus:ring-[#0A0A0C]"
                    />
                    <button
                      type="submit"
                      disabled={submittingComment || !commentText.trim()}
                      aria-label="Send comment"
                      className="min-h-[46px] min-w-[46px] rounded-full bg-[#0A0A0C] text-white flex items-center justify-center hover:bg-zinc-800 disabled:opacity-40 transition-colors shrink-0"
                    >
                      <Send className="w-4 h-4" />
                    </button>
                  </div>
                </div>
              </form>
            )}
          </motion.div>
        )}
      </AnimatePresence>

      {/* Media Crop & Video Trim Editor */}
      <AnimatePresence>
        {editorMode && (localPreviewUrl || mediaUrl) && (
          <MediaEditorModal
            mode={editorMode}
            sourceUrl={localPreviewUrl || mediaUrl}
            fileName={selectedFileName || 'kodax-media'}
            initialTrimStart={videoTrim?.start || 0}
            initialTrimEnd={videoTrim?.end || 0}
            onClose={() => setEditorMode(null)}
            onApplyImage={({ file, previewUrl }) => {
              if (localPreviewUrl && localPreviewUrl.startsWith('blob:')) {
                URL.revokeObjectURL(localPreviewUrl);
              }
              setEditorMode(null);
              startSilentBackgroundUpload(file, 'image', previewUrl);
            }}
            onApplyVideoTrim={({ startTime, endTime }) => {
              setVideoTrim({ start: startTime, end: endTime });
              setEditorMode(null);
            }}
          />
        )}
      </AnimatePresence>

      {/* Search Gamers Modal */}
      <AnimatePresence>
        {searchOpen && (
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
              transition={{ duration: 0.18, ease: [0.16, 1, 0.3, 1] }}
              className="w-full sm:max-w-md max-h-[84dvh] flex flex-col bg-white rounded-t-3xl sm:rounded-3xl p-5 shadow-2xl"
            >
              <div className="flex items-center justify-between gap-2 pb-3 border-b border-black/10">
                <div className="flex items-center gap-2 min-w-0">
                  {selectedSearchUser && (
                    <button
                      type="button"
                      onClick={() => setSelectedSearchUser(null)}
                      aria-label="Back to search results"
                      className="min-h-[40px] min-w-[40px] -ml-1 flex items-center justify-center rounded-full hover:bg-black/5 text-[#0A0A0C]"
                    >
                      <ArrowLeft className="w-5 h-5" />
                    </button>
                  )}
                  <h2 className="font-display text-xl font-bold text-[#0A0A0C] truncate">
                    {selectedSearchUser ? selectedSearchUser.displayName : 'Search Gamers'}
                  </h2>
                </div>
                <button
                  type="button"
                  onClick={() => {
                    setSearchOpen(false);
                    setSelectedSearchUser(null);
                  }}
                  aria-label="Close search"
                  className="min-h-[44px] min-w-[44px] flex items-center justify-center rounded-full hover:bg-black/5 text-zinc-600"
                >
                  <X className="w-5 h-5" />
                </button>
              </div>

              {selectedSearchUser ? (
                <div className="flex-1 overflow-y-auto pt-4 space-y-5 no-scrollbar">
                  <div className="flex flex-col items-center text-center space-y-3">
                    {selectedSearchUser.avatarUrl ? (
                      <button
                        type="button"
                        onClick={() =>
                          setCreatorImageLightbox({
                            url: selectedSearchUser.avatarUrl!,
                            label: selectedSearchUser.displayName,
                          })
                        }
                        aria-label={`View ${selectedSearchUser.displayName} profile picture fullscreen`}
                        className="w-20 h-20 rounded-full bg-[#0A0A0C] text-white flex items-center justify-center text-xl font-display font-bold overflow-hidden shadow-md cursor-zoom-in"
                      >
                        <img
                          src={selectedSearchUser.avatarUrl}
                          alt={selectedSearchUser.displayName}
                          referrerPolicy="no-referrer"
                          className="w-full h-full object-cover"
                        />
                      </button>
                    ) : (
                      <div className="w-20 h-20 rounded-full bg-[#0A0A0C] text-white flex items-center justify-center text-xl font-display font-bold overflow-hidden shadow-md">
                        {selectedSearchUser.displayName.slice(0, 2).toUpperCase()}
                      </div>
                    )}

                    <div>
                      <div className="flex items-center justify-center gap-1.5">
                        <h3 className="font-display text-xl font-bold text-[#0A0A0C]">
                          {selectedSearchUser.displayName}
                        </h3>
                        {followingIds.has(selectedSearchUser.uid) &&
                          followerIds.has(selectedSearchUser.uid) && (
                            <span className="px-2 py-0.5 rounded-full bg-emerald-100 text-emerald-800 text-[10px] font-bold">
                              Mutual
                            </span>
                          )}
                      </div>
                      <p className="text-sm text-zinc-500">@{selectedSearchUser.handle}</p>
                    </div>

                    {selectedSearchUser.favoriteGame && (
                      <div className="inline-flex items-center gap-1.5 px-3.5 py-1.5 rounded-full bg-zinc-100 text-xs font-semibold text-[#0A0A0C]">
                        <Gamepad2 className="w-3.5 h-3.5" />
                        <span>{selectedSearchUser.favoriteGame}</span>
                      </div>
                    )}

                    {selectedSearchUser.uid !== currentUserId && (() => {
                      const isFollowingGamer = followingIds.has(selectedSearchUser.uid);
                      const isFollowerGamer = followerIds.has(selectedSearchUser.uid);
                      const isMutual = isFollowingGamer && isFollowerGamer;
                      const dmRestricted = !canStartDirectMessage(
                        selectedSearchUser.dmPrivacy,
                        isMutual
                      );

                      return (
                        <div className="w-full space-y-2">
                          <div className="grid grid-cols-2 gap-2">
                            <button
                              type="button"
                              disabled={followBusyUid === selectedSearchUser.uid}
                              onClick={() => void handleToggleFollow(selectedSearchUser)}
                              className={`min-h-[44px] rounded-full text-sm font-bold flex items-center justify-center gap-1.5 transition-colors disabled:opacity-50 ${
                                isFollowingGamer
                                  ? 'bg-zinc-100 hover:bg-zinc-200 text-[#0A0A0C]'
                                  : 'bg-[#0A0A0C] hover:bg-zinc-800 text-white'
                              }`}
                            >
                              {isFollowingGamer ? (
                                <>
                                  <UserCheck className="w-4 h-4" />
                                  <span>Following</span>
                                </>
                              ) : (
                                <>
                                  <UserPlus className="w-4 h-4" />
                                  <span>{isFollowerGamer ? 'Follow Back' : 'Follow'}</span>
                                </>
                              )}
                            </button>

                            <button
                              type="button"
                              onClick={() => {
                                void handleDirectChatCheck(selectedSearchUser).then((ok) => {
                                  if (ok) setSearchOpen(false);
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
                          </div>
                          {dmRestricted && (
                            <p className="text-[11px] text-zinc-500">
                              Mutual follows required to DM @{selectedSearchUser.handle}
                            </p>
                          )}
                        </div>
                      );
                    })()}
                  </div>

                  <div className="space-y-2.5 pt-2 border-t border-black/10">
                    <p className="text-xs font-bold text-zinc-500 uppercase tracking-wider">
                      Recent Posts ({selectedUserPosts.length})
                    </p>
                    {selectedUserPosts.length === 0 ? (
                      <p className="text-sm text-zinc-500 py-4 text-center">
                        No public posts in the feed yet.
                      </p>
                    ) : (
                      <div className="grid grid-cols-3 gap-1.5">
                        {selectedUserPosts.slice(0, 9).map((post) => {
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
              ) : (
                <>
                  <div className="py-3">
                    <div className="relative">
                      <Search className="w-4 h-4 text-zinc-400 absolute left-3.5 top-1/2 -translate-y-1/2 pointer-events-none" />
                      <input
                        type="text"
                        autoFocus
                        value={userSearchQuery}
                        onChange={(e) => setUserSearchQuery(e.target.value)}
                        placeholder="Search by name, @handle, or game..."
                        className="w-full min-h-[44px] rounded-full bg-zinc-100 pl-10 pr-4 text-base text-[#0A0A0C] placeholder:text-zinc-500 focus:outline-none focus:ring-2 focus:ring-[#0A0A0C]"
                      />
                    </div>
                  </div>

                  <div className="flex-1 overflow-y-auto divide-y divide-black/5 no-scrollbar">
                    {searchableUsers.length === 0 ? (
                      <div className="py-10 text-center space-y-2">
                        <p className="font-display text-base font-bold text-[#0A0A0C]">
                          No gamers found
                        </p>
                        <p className="text-sm text-zinc-500">
                          {currentUserId
                            ? 'Try searching another name, @handle, or game.'
                            : 'Sign in to search all registered Kodax players.'}
                        </p>
                      </div>
                    ) : (
                      searchableUsers.map((gamer) => (
                        <button
                          key={gamer.uid}
                          type="button"
                          onClick={() => setSelectedSearchUser(gamer)}
                          className="w-full py-3 px-2 flex items-center gap-3 hover:bg-zinc-50 text-left transition-colors"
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
                      ))
                    )}
                  </div>
                </>
              )}
            </motion.div>
          </motion.div>
        )}
      </AnimatePresence>

      {/* Fullscreen Avatar / Cover Preview Lightbox */}
      <AnimatePresence>
        {creatorImageLightbox && (
          <motion.div
            initial={{ opacity: 0 }}
            animate={{ opacity: 1 }}
            exit={{ opacity: 0 }}
            onClick={() => setCreatorImageLightbox(null)}
            className="fixed inset-0 z-[70] bg-black/95 flex flex-col items-center justify-center p-4"
          >
            <button
              type="button"
              onClick={() => setCreatorImageLightbox(null)}
              aria-label="Close image preview"
              className="absolute top-4 right-4 w-10 h-10 rounded-full bg-white/15 hover:bg-white/25 text-white flex items-center justify-center"
            >
              <X className="w-5 h-5" />
            </button>
            <img
              src={creatorImageLightbox.url}
              alt={creatorImageLightbox.label}
              referrerPolicy="no-referrer"
              onClick={(e) => e.stopPropagation()}
              className="max-w-full max-h-[82dvh] object-contain rounded-2xl shadow-2xl"
            />
            <p className="mt-3 text-sm font-semibold text-white/85">
              {creatorImageLightbox.label}
            </p>
          </motion.div>
        )}
      </AnimatePresence>
    </div>
  );
}
