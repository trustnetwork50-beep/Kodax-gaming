import React, { useEffect, useRef, useState } from 'react';
import {
  collection,
  doc,
  getDoc,
  limit,
  onSnapshot,
  orderBy,
  query,
  serverTimestamp,
  setDoc,
  updateDoc,
  where,
} from 'firebase/firestore';
import {
  ArrowLeft,
  Award,
  Bookmark,
  Camera,
  Check,
  Gamepad2,
  Grid3X3,
  Heart,
  Lock,
  LogIn,
  LogOut,
  MapPin,
  MessageCircle,
  Play,
  Settings,
  UserCheck,
  UserPlus,
  Users,
  X,
} from 'lucide-react';
import { AnimatePresence, motion } from 'motion/react';
import { db, handleFirestoreError, OperationType, signOutUser } from '../firebase';
import {
  DmPrivacy,
  FeedPost,
  FollowRecord,
  GamerDirectoryEntry,
  PostType,
  UserProfile,
  UserSettings,
  VALIDATION_LIMITS,
} from '../types';
import {
  getVideoPosterUrl,
  optimizeMediaDeliveryUrl,
  uploadToCloudinary,
} from '../utils/cloudinary';
import { canStartDirectMessage, followUser, unfollowUser } from '../utils/follows';
import { formatCompactNumber, formatRelativeTime } from '../utils/media';
import { getThoughtTheme } from '../utils/thoughtThemes';
import { FeedVideoPlayer } from './FeedVideoPlayer';

interface ProfileViewProps {
  currentUserId: string | null;
  profile: UserProfile | null;
  onRequireAuth: () => void;
  onProfileUpdated: (updated: UserProfile) => void;
  onStartDirectChat?: (gamer: GamerDirectoryEntry) => void;
}

type ProfileTab = 'grid' | 'liked' | 'saved';

export function ProfileView({
  currentUserId,
  profile,
  onRequireAuth,
  onProfileUpdated,
  onStartDirectChat,
}: ProfileViewProps) {
  const [tab, setTab] = useState<ProfileTab>('grid');
  const [userPosts, setUserPosts] = useState<FeedPost[]>([]);
  const [likedPosts, setLikedPosts] = useState<FeedPost[]>([]);
  const [savedPosts, setSavedPosts] = useState<FeedPost[]>([]);
  const [followers, setFollowers] = useState<FollowRecord[]>([]);
  const [following, setFollowing] = useState<FollowRecord[]>([]);
  const [followListTab, setFollowListTab] = useState<'followers' | 'following' | null>(null);
  const [followBusyUid, setFollowBusyUid] = useState<string | null>(null);
  const [followNotice, setFollowNotice] = useState<string | null>(null);

  const [selectedPost, setSelectedPost] = useState<FeedPost | null>(null);
  const [settingsOpen, setSettingsOpen] = useState(false);
  const [uploadingAvatar, setUploadingAvatar] = useState(false);
  const [uploadingCover, setUploadingCover] = useState(false);
  const [coverPreviewUrl, setCoverPreviewUrl] = useState<string | null>(null);
  const [coverLoadError, setCoverLoadError] = useState(false);
  const [lightboxImage, setLightboxImage] = useState<{ url: string; label: string } | null>(null);

  // Editable profile fields
  const [displayName, setDisplayName] = useState('');
  const [handle, setHandle] = useState('');
  const [bio, setBio] = useState('');
  const [favoriteGame, setFavoriteGame] = useState('');
  const [experienceLevel, setExperienceLevel] = useState('');
  const [playStyle, setPlayStyle] = useState('');
  const [region, setRegion] = useState('');
  const [dmPrivacy, setDmPrivacy] = useState<DmPrivacy>('everyone');

  // Private settings
  const [streamQuality, setStreamQuality] = useState<'Auto' | '1080p60' | '720p'>('Auto');
  const [liveNotifications, setLiveNotifications] = useState(true);
  const [communityMentions, setCommunityMentions] = useState(true);
  const [showOnlineStatus, setShowOnlineStatus] = useState(true);

  const [saving, setSaving] = useState(false);
  const [saveMessage, setSaveMessage] = useState<string | null>(null);
  const [errorMsg, setErrorMsg] = useState<string | null>(null);

  const avatarInputRef = useRef<HTMLInputElement | null>(null);
  const coverInputRef = useRef<HTMLInputElement | null>(null);

  useEffect(() => {
    if (!profile) return;
    setDisplayName(profile.displayName || '');
    setHandle(profile.handle || '');
    setBio(profile.bio || '');
    setFavoriteGame(profile.favoriteGame || '');
    setExperienceLevel(profile.experienceLevel || '');
    setPlayStyle(profile.playStyle || '');
    setRegion(profile.region || '');
    setDmPrivacy(profile.dmPrivacy === 'mutuals' ? 'mutuals' : 'everyone');
    setCoverLoadError(false);
  }, [profile]);

  useEffect(() => {
    return () => {
      if (coverPreviewUrl && coverPreviewUrl.startsWith('blob:')) {
        URL.revokeObjectURL(coverPreviewUrl);
      }
    };
  }, [coverPreviewUrl]);

  useEffect(() => {
    if (!currentUserId) return;
    let cancelled = false;

    const settingsRef = doc(db, 'users', currentUserId, 'private', 'settings');
    void getDoc(settingsRef)
      .then((snap) => {
        if (cancelled) return;
        if (snap.exists()) {
          const data = snap.data() as Partial<UserSettings>;
          if (data.streamQuality) setStreamQuality(data.streamQuality);
          if (typeof data.liveNotifications === 'boolean') {
            setLiveNotifications(data.liveNotifications);
          }
          if (typeof data.communityMentions === 'boolean') {
            setCommunityMentions(data.communityMentions);
          }
          if (typeof data.showOnlineStatus === 'boolean') {
            setShowOnlineStatus(data.showOnlineStatus);
          }
        }
      })
      .catch((error) => {
        handleFirestoreError(
          error,
          OperationType.GET,
          `users/${currentUserId}/private/settings`
        );
      });

    return () => {
      cancelled = true;
    };
  }, [currentUserId]);

  // Subscribe to public posts, user's liked post IDs & user's saved post IDs
  useEffect(() => {
    if (!currentUserId) {
      setUserPosts([]);
      setLikedPosts([]);
      setSavedPosts([]);
      return;
    }

    let likedIdSet = new Set<string>();
    let savedIdSet = new Set<string>();
    let allPublicPosts: FeedPost[] = [];

    const syncDerived = () => {
      setUserPosts(allPublicPosts.filter((p) => p.authorId === currentUserId));
      setLikedPosts(allPublicPosts.filter((p) => likedIdSet.has(p.id)));
      setSavedPosts(allPublicPosts.filter((p) => savedIdSet.has(p.id)));
    };

    const unsubLiked = onSnapshot(
      query(collection(db, 'users', currentUserId, 'likedPosts'), limit(100)),
      (snap) => {
        likedIdSet = new Set(snap.docs.map((d) => d.id));
        syncDerived();
      },
      (error) => {
        handleFirestoreError(error, OperationType.LIST, `users/${currentUserId}/likedPosts`);
      }
    );

    const unsubSaved = onSnapshot(
      query(collection(db, 'users', currentUserId, 'savedPosts'), limit(100)),
      (snap) => {
        savedIdSet = new Set(snap.docs.map((d) => d.id));
        syncDerived();
      },
      (error) => {
        handleFirestoreError(error, OperationType.LIST, `users/${currentUserId}/savedPosts`);
      }
    );

    const q = query(
      collection(db, 'posts'),
      where('visibility', '==', 'public'),
      orderBy('createdAt', 'desc'),
      limit(50)
    );

    const unsubPosts = onSnapshot(
      q,
      (snapshot) => {
        allPublicPosts = snapshot.docs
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
            visibility: 'public',
            likeCount: Number(data.likeCount || 0),
            commentCount: Number(data.commentCount || 0),
            createdAtMs:
              data.createdAt && typeof data.createdAt.toMillis === 'function'
                ? data.createdAt.toMillis()
                : Date.now(),
            };
          });
        syncDerived();
      },
      (error) => {
        handleFirestoreError(error, OperationType.LIST, 'posts');
      }
    );

    return () => {
      unsubLiked();
      unsubSaved();
      unsubPosts();
    };
  }, [currentUserId]);

  // Subscribe to Followers & Following subcollections
  useEffect(() => {
    if (!currentUserId) {
      setFollowers([]);
      setFollowing([]);
      return;
    }

    const unsubFollowers = onSnapshot(
      query(
        collection(db, 'users', currentUserId, 'followers'),
        where('userId', '==', currentUserId),
        limit(200)
      ),
      (snap) => {
        setFollowers(
          snap.docs
            .map((d) => {
              const data = d.data();
              return {
                uid: String(data.followerId || d.id),
                displayName: String(data.displayName || 'Player'),
                handle: String(data.handle || 'kodax'),
                avatarUrl: data.avatarUrl ? String(data.avatarUrl) : undefined,
                createdAtMs:
                  data.createdAt && typeof data.createdAt.toMillis === 'function'
                    ? data.createdAt.toMillis()
                    : Date.now(),
              };
            })
            .sort((a, b) => b.createdAtMs - a.createdAtMs)
        );
      },
      (error) => {
        handleFirestoreError(error, OperationType.LIST, `users/${currentUserId}/followers`);
      }
    );

    const unsubFollowing = onSnapshot(
      query(
        collection(db, 'users', currentUserId, 'following'),
        where('userId', '==', currentUserId),
        limit(200)
      ),
      (snap) => {
        setFollowing(
          snap.docs
            .map((d) => {
              const data = d.data();
              return {
                uid: String(data.targetUserId || d.id),
                displayName: String(data.displayName || 'Player'),
                handle: String(data.handle || 'kodax'),
                avatarUrl: data.avatarUrl ? String(data.avatarUrl) : undefined,
                createdAtMs:
                  data.createdAt && typeof data.createdAt.toMillis === 'function'
                    ? data.createdAt.toMillis()
                    : Date.now(),
              };
            })
            .sort((a, b) => b.createdAtMs - a.createdAtMs)
        );
      },
      (error) => {
        handleFirestoreError(error, OperationType.LIST, `users/${currentUserId}/following`);
      }
    );

    return () => {
      unsubFollowers();
      unsubFollowing();
    };
  }, [currentUserId]);

  const handleUploadImage = async (file: File, target: 'avatar' | 'cover') => {
    if (!currentUserId || !profile) return;
    setErrorMsg(null);
    if (target === 'avatar') {
      setUploadingAvatar(true);
    } else {
      setUploadingCover(true);
      setCoverLoadError(false);
      setCoverPreviewUrl(URL.createObjectURL(file));
    }

    try {
      const uploaded = await uploadToCloudinary(file, {
        folder: 'kodax/profiles',
        resourceType: 'image',
      });
      const field = target === 'avatar' ? 'avatarUrl' : 'coverUrl';
      await updateDoc(doc(db, 'users', currentUserId), {
        [field]: uploaded.secureUrl,
        updatedAt: serverTimestamp(),
      });

      if (target === 'avatar') {
        const dirPayload: Record<string, unknown> = {
          uid: currentUserId,
          displayName: profile.displayName.slice(0, VALIDATION_LIMITS.DISPLAY_NAME_MAX),
          handle: profile.handle.slice(0, VALIDATION_LIMITS.HANDLE_MAX),
          avatarUrl: uploaded.secureUrl,
          searchable: true,
          updatedAt: serverTimestamp(),
        };
        if (profile.favoriteGame) dirPayload.favoriteGame = profile.favoriteGame;
        await setDoc(doc(db, 'gamerDirectory', currentUserId), dirPayload, { merge: true });
      } else {
        setCoverLoadError(false);
      }

      onProfileUpdated({
        ...profile,
        [field]: uploaded.secureUrl,
      });
    } catch (err) {
      if (err instanceof Error && err.message.startsWith('{')) {
        throw err;
      }
      setErrorMsg(err instanceof Error ? err.message : 'Failed to update image. Please try again.');
    } finally {
      setUploadingAvatar(false);
      setUploadingCover(false);
      if (target === 'cover') {
        setCoverPreviewUrl(null);
      }
    }
  };

  const handleRemoveCover = async () => {
    if (!currentUserId || !profile || !profile.coverUrl) return;
    setErrorMsg(null);
    setUploadingCover(true);
    try {
      await updateDoc(doc(db, 'users', currentUserId), {
        coverUrl: '',
        updatedAt: serverTimestamp(),
      });
      onProfileUpdated({
        ...profile,
        coverUrl: undefined,
      });
    } catch (error) {
      handleFirestoreError(error, OperationType.UPDATE, `users/${currentUserId}`);
    } finally {
      setUploadingCover(false);
    }
  };

  const handleSaveSettings = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!currentUserId || !profile) return;
    setErrorMsg(null);
    setSaveMessage(null);

    const cleanName = displayName.trim();
    const cleanHandle = handle.trim().replace(/^@+/, '');
    if (!cleanName || cleanName.length > VALIDATION_LIMITS.DISPLAY_NAME_MAX) {
      setErrorMsg('Display name must be between 1 and 60 characters.');
      return;
    }
    if (
      cleanHandle.length < 2 ||
      cleanHandle.length > VALIDATION_LIMITS.HANDLE_MAX ||
      !/^[a-zA-Z0-9_.\-]+$/.test(cleanHandle)
    ) {
      setErrorMsg('Handle must be 2–40 characters (letters, numbers, _, ., -).');
      return;
    }

    const cleanBio = bio.trim().slice(0, VALIDATION_LIMITS.BIO_MAX);
    const cleanGame = favoriteGame.trim().slice(0, 50);
    const cleanExp = experienceLevel.trim().slice(0, 40);
    const cleanStyle = playStyle.trim().slice(0, 60);
    const cleanRegion = region.trim().slice(0, 40);

    setSaving(true);
    try {
      await updateDoc(doc(db, 'users', currentUserId), {
        displayName: cleanName,
        handle: cleanHandle,
        bio: cleanBio,
        favoriteGame: cleanGame,
        experienceLevel: cleanExp,
        playStyle: cleanStyle,
        region: cleanRegion,
        dmPrivacy,
        onboardingCompleted: true,
        updatedAt: serverTimestamp(),
      });

      const dirPayload: Record<string, unknown> = {
        uid: currentUserId,
        displayName: cleanName,
        handle: cleanHandle,
        dmPrivacy,
        searchable: true,
        updatedAt: serverTimestamp(),
      };
      if (cleanGame) dirPayload.favoriteGame = cleanGame;
      if (profile.avatarUrl && profile.avatarUrl.length <= VALIDATION_LIMITS.MEDIA_URL_MAX) {
        dirPayload.avatarUrl = profile.avatarUrl;
      }
      await setDoc(doc(db, 'gamerDirectory', currentUserId), dirPayload, { merge: true });

      await setDoc(
        doc(db, 'users', currentUserId, 'private', 'settings'),
        {
          uid: currentUserId,
          streamQuality,
          liveNotifications,
          communityMentions,
          showOnlineStatus,
          updatedAt: serverTimestamp(),
        },
        { merge: true }
      );

      onProfileUpdated({
        ...profile,
        displayName: cleanName,
        handle: cleanHandle,
        bio: cleanBio,
        favoriteGame: cleanGame,
        experienceLevel: cleanExp,
        playStyle: cleanStyle,
        region: cleanRegion,
        dmPrivacy,
        onboardingCompleted: true,
      });

      setSaveMessage('Settings saved.');
      setTimeout(() => setSaveMessage(null), 2400);
    } catch (error) {
      handleFirestoreError(error, OperationType.UPDATE, `users/${currentUserId}`);
    } finally {
      setSaving(false);
    }
  };

  // Signed-out TikTok-style Centered Preview (no cover image)
  if (!currentUserId || !profile) {
    return (
      <div className="max-w-2xl mx-auto px-4 pt-3 pb-24">
        <div className="glass-surface rounded-3xl overflow-hidden text-center pt-8 pb-8">
          <div className="relative flex flex-col items-center px-6 space-y-3">
            <div className="w-24 h-24 rounded-full bg-[#0A0A0C] text-white border-4 border-white flex items-center justify-center shadow-lg font-display text-2xl font-bold">
              KX
            </div>
            <div>
              <h1 className="font-display text-2xl font-bold text-[#0A0A0C]">
                Your Kodax Profile
              </h1>
              <p className="text-sm text-zinc-500">@gamer</p>
            </div>
            <p className="text-base text-zinc-600 max-w-sm leading-relaxed">
              Sign in to customize your profile picture, post grid, and stream preferences.
            </p>
            <button
              type="button"
              onClick={onRequireAuth}
              className="min-h-[48px] px-7 rounded-xl bg-[#0A0A0C] text-white text-base font-semibold inline-flex items-center gap-2 hover:bg-zinc-800 transition-colors"
            >
              <LogIn className="w-4 h-4" />
              <span>Sign In</span>
            </button>
          </div>
        </div>
      </div>
    );
  }

  const totalLikes = userPosts.reduce((sum, p) => sum + p.likeCount, 0);
  const followerIdSet = new Set(followers.map((f) => f.uid));
  const followingIdSet = new Set(following.map((f) => f.uid));
  const gridPosts =
    tab === 'liked' ? likedPosts : tab === 'saved' ? savedPosts : userPosts;

  const handleToggleFollow = async (target: FollowRecord) => {
    if (!currentUserId || !profile || followBusyUid === target.uid) return;
    setFollowBusyUid(target.uid);
    try {
      if (followingIdSet.has(target.uid)) {
        await unfollowUser(currentUserId, target.uid);
      } else {
        await followUser(currentUserId, profile, target);
      }
    } finally {
      setFollowBusyUid(null);
    }
  };

  const handleMessageFromFollowList = async (person: FollowRecord) => {
    if (!currentUserId || !onStartDirectChat) return;
    setFollowNotice(null);
    const isMutual = followerIdSet.has(person.uid) && followingIdSet.has(person.uid);

    let targetDmPrivacy: DmPrivacy = 'everyone';
    try {
      const snap = await getDoc(doc(db, 'users', person.uid));
      if (snap.exists() && snap.data().dmPrivacy === 'mutuals') {
        targetDmPrivacy = 'mutuals';
      }
    } catch {
      // ignore fallback
    }

    if (!canStartDirectMessage(targetDmPrivacy, isMutual)) {
      setFollowNotice(
        `@${person.handle} only accepts new DMs from Mutual Follows. Follow each other to chat.`
      );
      return;
    }

    setFollowListTab(null);
    onStartDirectChat({
      uid: person.uid,
      displayName: person.displayName,
      handle: person.handle,
      avatarUrl: person.avatarUrl,
      dmPrivacy: targetDmPrivacy,
      searchable: true,
      updatedAtMs: Date.now(),
    });
  };

  return (
    <div className="w-full max-w-3xl mx-auto px-0 sm:px-4 pt-0 sm:pt-3 pb-24 space-y-3.5 overflow-x-clip">
      <input
        ref={avatarInputRef}
        type="file"
        accept="image/*"
        className="hidden"
        onChange={(e) => {
          const f = e.target.files?.[0];
          e.target.value = '';
          if (f) void handleUploadImage(f, 'avatar');
        }}
      />
      <input
        ref={coverInputRef}
        type="file"
        accept="image/*"
        className="hidden"
        onChange={(e) => {
          const f = e.target.files?.[0];
          e.target.value = '';
          if (f) void handleUploadImage(f, 'cover');
        }}
      />

      {/* TikTok-Inspired Centered Profile Header (Custom Cover Optional, No Default Cover) */}
      <div className="bg-white/85 backdrop-blur-xl sm:glass-surface sm:rounded-3xl overflow-hidden pb-6">
        {(() => {
          const activeCoverSrc =
            coverPreviewUrl || (!coverLoadError ? profile.coverUrl : undefined);
          return (
            <div className="relative h-32 sm:h-40 w-full overflow-hidden bg-zinc-100 border-b border-black/5">
              {activeCoverSrc && (
                <button
                  type="button"
                  onClick={() =>
                    setLightboxImage({
                      url: activeCoverSrc,
                      label: `${profile.displayName} cover`,
                    })
                  }
                  aria-label="View cover photo fullscreen"
                  className="w-full h-full block cursor-zoom-in"
                >
                  <img
                    src={activeCoverSrc}
                    alt={`${profile.displayName} cover`}
                    referrerPolicy="no-referrer"
                    onError={() => setCoverLoadError(true)}
                    className="w-full h-full object-cover"
                  />
                </button>
              )}

              <div className="absolute top-3 right-3 flex items-center gap-1.5 z-10">
                {profile.coverUrl && !uploadingCover && (
                  <button
                    type="button"
                    onClick={(e) => {
                      e.stopPropagation();
                      void handleRemoveCover();
                    }}
                    aria-label="Remove cover image"
                    title="Remove cover"
                    className="w-9 h-9 rounded-full bg-white/90 hover:bg-white text-[#0A0A0C] border border-black/10 shadow-sm backdrop-blur-md flex items-center justify-center transition-colors"
                  >
                    <X className="w-4 h-4" />
                  </button>
                )}
                <button
                  type="button"
                  disabled={uploadingCover}
                  onClick={(e) => {
                    e.stopPropagation();
                    coverInputRef.current?.click();
                  }}
                  className="min-h-[36px] px-3 rounded-full text-xs font-semibold inline-flex items-center gap-1.5 backdrop-blur-md transition-colors disabled:opacity-60 bg-white/90 hover:bg-white text-[#0A0A0C] border border-black/10 shadow-sm"
                >
                  <Camera className="w-3.5 h-3.5" />
                  <span>
                    {uploadingCover
                      ? 'Uploading...'
                      : activeCoverSrc
                        ? 'Change cover'
                        : 'Add cover'}
                  </span>
                </button>
              </div>
            </div>
          );
        })()}

        {/* Centered Avatar + Handle + Stats + Actions + Bio */}
        <div className="relative flex flex-col items-center text-center px-5 -mt-12 space-y-3">
          <div className="relative">
            {profile.avatarUrl ? (
              <button
                type="button"
                onClick={() =>
                  setLightboxImage({
                    url: profile.avatarUrl!,
                    label: profile.displayName,
                  })
                }
                aria-label="View profile picture fullscreen"
                className="w-24 h-24 rounded-full bg-[#0A0A0C] text-white border-4 border-white overflow-hidden flex items-center justify-center text-2xl font-display font-bold shadow-md cursor-zoom-in"
              >
                <img
                  src={profile.avatarUrl}
                  alt={profile.displayName}
                  referrerPolicy="no-referrer"
                  className="w-full h-full object-cover"
                />
              </button>
            ) : (
              <div className="w-24 h-24 rounded-full bg-[#0A0A0C] text-white border-4 border-white overflow-hidden flex items-center justify-center text-2xl font-display font-bold shadow-md">
                {profile.displayName.slice(0, 2).toUpperCase()}
              </div>
            )}
            <button
              type="button"
              disabled={uploadingAvatar}
              onClick={() => avatarInputRef.current?.click()}
              aria-label="Change profile picture"
              className="absolute bottom-0 right-0 w-9 h-9 rounded-full bg-[#0A0A0C] text-white border-2 border-white flex items-center justify-center hover:bg-zinc-800 transition-colors disabled:opacity-70"
            >
              <Camera className="w-4 h-4" />
            </button>
          </div>

          <div>
            <h1 className="font-display text-2xl font-bold text-[#0A0A0C]">
              {profile.displayName}
            </h1>
            <p className="text-sm font-medium text-zinc-500">@{profile.handle}</p>
          </div>

          {/* 4-Column Metrics: Followers | Following | Posts | Likes */}
          <div className="grid grid-cols-4 divide-x divide-black/10 w-full max-w-md py-1">
            <button
              type="button"
              onClick={() => {
                setFollowNotice(null);
                setFollowListTab('followers');
              }}
              className="px-2 rounded-l-xl hover:bg-black/5 py-1 transition-colors"
            >
              <div className="text-lg font-bold text-[#0A0A0C] font-mono-nums">
                {formatCompactNumber(followers.length)}
              </div>
              <div className="text-xs font-medium text-zinc-500">Followers</div>
            </button>
            <button
              type="button"
              onClick={() => {
                setFollowNotice(null);
                setFollowListTab('following');
              }}
              className="px-2 hover:bg-black/5 py-1 transition-colors"
            >
              <div className="text-lg font-bold text-[#0A0A0C] font-mono-nums">
                {formatCompactNumber(following.length)}
              </div>
              <div className="text-xs font-medium text-zinc-500">Following</div>
            </button>
            <div className="px-2 py-1">
              <div className="text-lg font-bold text-[#0A0A0C] font-mono-nums">
                {formatCompactNumber(userPosts.length)}
              </div>
              <div className="text-xs font-medium text-zinc-500">Posts</div>
            </div>
            <div className="px-2 py-1">
              <div className="text-lg font-bold text-[#0A0A0C] font-mono-nums">
                {formatCompactNumber(totalLikes)}
              </div>
              <div className="text-xs font-medium text-zinc-500">Likes</div>
            </div>
          </div>

          {/* TikTok Action Row: Edit profile + Full-Page Settings Gear */}
          <div className="flex items-center justify-center gap-2">
            <button
              type="button"
              onClick={() => setSettingsOpen(true)}
              className="min-h-[44px] px-5 rounded-xl bg-[#0A0A0C] text-white text-sm font-semibold hover:bg-zinc-800 transition-colors"
            >
              Edit profile
            </button>
            <button
              type="button"
              onClick={() => setSettingsOpen(true)}
              aria-label="Open settings"
              className="min-h-[44px] min-w-[44px] rounded-xl bg-zinc-100 hover:bg-zinc-200 text-[#0A0A0C] flex items-center justify-center transition-colors"
            >
              <Settings className="w-4 h-4" />
            </button>
          </div>

          {/* Bio + Gamer Info Chosen by User */}
          {(profile.bio ||
            profile.favoriteGame ||
            profile.experienceLevel ||
            profile.playStyle ||
            profile.region) && (
            <div className="space-y-2 max-w-md pt-0.5">
              {profile.bio && (
                <p className="text-[15.5px] text-zinc-700 leading-relaxed">{profile.bio}</p>
              )}
              <div className="flex flex-wrap items-center justify-center gap-1.5 text-xs font-semibold text-zinc-600">
                {profile.favoriteGame && (
                  <span className="inline-flex items-center gap-1 px-3 py-1 rounded-full bg-zinc-100">
                    <Gamepad2 className="w-3.5 h-3.5" />
                    {profile.favoriteGame}
                  </span>
                )}
                {profile.experienceLevel && (
                  <span className="inline-flex items-center gap-1 px-3 py-1 rounded-full bg-zinc-100">
                    <Award className="w-3.5 h-3.5" />
                    {profile.experienceLevel}
                  </span>
                )}
                {profile.playStyle && (
                  <span className="inline-flex items-center gap-1 px-3 py-1 rounded-full bg-zinc-100">
                    {profile.playStyle}
                  </span>
                )}
                {profile.region && (
                  <span className="inline-flex items-center gap-1 px-3 py-1 rounded-full bg-zinc-100">
                    <MapPin className="w-3.5 h-3.5" />
                    {profile.region}
                  </span>
                )}
              </div>
            </div>
          )}
        </div>
      </div>

      {errorMsg && !settingsOpen && (
        <div className="mx-4 sm:mx-0 rounded-2xl bg-red-50 border border-red-200 px-4 py-3 text-sm font-medium text-red-700">
          {errorMsg}
        </div>
      )}

      {/* TikTok Icon Tab Bar: Posts | Liked | Saved */}
      <div className="bg-white/85 backdrop-blur-xl sm:glass-surface sm:rounded-3xl overflow-hidden">
        <div className="grid grid-cols-3 border-b border-black/10">
          {(
            [
              { id: 'grid', label: 'Posts', icon: Grid3X3 },
              { id: 'liked', label: 'Liked', icon: Heart },
              { id: 'saved', label: 'Saved', icon: Bookmark },
            ] as { id: ProfileTab; label: string; icon: typeof Grid3X3 }[]
          ).map((item) => {
            const Icon = item.icon;
            const active = tab === item.id;
            return (
              <button
                key={item.id}
                type="button"
                onClick={() => setTab(item.id)}
                className={`relative min-h-[48px] flex items-center justify-center gap-2 text-sm font-semibold transition-colors ${
                  active ? 'text-[#0A0A0C]' : 'text-zinc-400 hover:text-zinc-700'
                }`}
              >
                <Icon className="w-4 h-4" />
                <span>{item.label}</span>
                {active && (
                  <span className="absolute bottom-0 left-1/4 right-1/4 h-[2.5px] bg-[#0A0A0C] rounded-full" />
                )}
              </button>
            );
          })}
        </div>

        {/* Grid Content */}
        {gridPosts.length === 0 ? (
          <div className="p-10 text-center space-y-2">
            <p className="font-display text-lg font-bold text-[#0A0A0C]">
              {tab === 'liked'
                ? 'No liked posts yet'
                : tab === 'saved'
                  ? 'No saved posts yet'
                  : 'No posts published yet'}
            </p>
            <p className="text-sm text-zinc-500">
              {tab === 'liked'
                ? 'Posts you like on the Home feed will appear here.'
                : tab === 'saved'
                  ? 'Bookmark posts on Home using the save icon to view them anytime here.'
                  : 'Share photos, clips, or thoughts on Home to build your grid.'}
            </p>
          </div>
        ) : (
          /* TikTok 3-Column Vertical Tile Grid */
          <div className="grid grid-cols-3 gap-0.5 sm:gap-1 p-0.5 sm:p-1">
            {gridPosts.map((post) => {
              const videoPoster = post.type === 'video' ? getVideoPosterUrl(post.mediaUrl) : '';
              return (
                <button
                  key={post.id}
                  type="button"
                  onClick={() => setSelectedPost(post)}
                  className="relative aspect-[3/4] bg-zinc-900 overflow-hidden group text-left focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[#0A0A0C]"
                >
                  {post.type === 'image' && post.mediaUrl ? (
                    <img
                      src={optimizeMediaDeliveryUrl(post.mediaUrl, 'image')}
                      alt={post.content}
                      referrerPolicy="no-referrer"
                      className="w-full h-full object-cover group-hover:scale-105 transition-transform duration-200"
                    />
                  ) : post.type === 'video' ? (
                    <>
                      {videoPoster ? (
                        <img
                          src={videoPoster}
                          alt={post.content}
                          referrerPolicy="no-referrer"
                          className="w-full h-full object-cover group-hover:scale-105 transition-transform duration-200"
                        />
                      ) : post.mediaUrl ? (
                        <video
                          src={`${optimizeMediaDeliveryUrl(post.mediaUrl, 'video')}#t=0.1`}
                          muted
                          playsInline
                          preload="metadata"
                          className="w-full h-full object-cover group-hover:scale-105 transition-transform duration-200"
                        />
                      ) : (
                        <div className="w-full h-full bg-gradient-to-br from-zinc-900 to-zinc-800 flex items-center justify-center">
                          <Play className="w-8 h-8 text-white/80" fill="currentColor" />
                        </div>
                      )}
                      <div className="absolute top-2 right-2 w-7 h-7 rounded-full bg-black/55 backdrop-blur-md text-white flex items-center justify-center shadow-sm">
                        <Play className="w-3.5 h-3.5 ml-0.5" fill="currentColor" />
                      </div>
                    </>
                  ) : (
                    (() => {
                      const tTheme = getThoughtTheme(post.thoughtBg);
                      return (
                        <div
                          className={`w-full h-full ${tTheme.cardClass} ${tTheme.textClass} p-3 flex items-center justify-center`}
                        >
                          <p className="text-sm font-medium line-clamp-4 leading-snug">
                            {post.content}
                          </p>
                        </div>
                      );
                    })()
                  )}

                  <div className="absolute inset-x-0 bottom-0 h-12 bg-gradient-to-t from-black/75 to-transparent pointer-events-none" />
                  <div className="absolute bottom-2 left-2.5 flex items-center gap-1 text-white text-xs font-bold font-mono-nums">
                    <Heart className="w-3.5 h-3.5" fill="currentColor" />
                    <span>{formatCompactNumber(post.likeCount)}</span>
                  </div>
                </button>
              );
            })}
          </div>
        )}
      </div>

      {/* Full-Page Personal Settings Overlay */}
      <AnimatePresence>
        {settingsOpen && (
          <motion.div
            initial={{ opacity: 0, y: 24 }}
            animate={{ opacity: 1, y: 0 }}
            exit={{ opacity: 0, y: 24 }}
            transition={{ duration: 0.18, ease: [0.16, 1, 0.3, 1] }}
            className="fixed inset-0 z-50 bg-white flex flex-col w-full h-dvh overflow-hidden pt-[env(safe-area-inset-top)] pb-[env(safe-area-inset-bottom)]"
          >
            {/* Full-Page Settings Top Bar */}
            <div className="h-14 px-4 border-b border-black/10 bg-white/95 backdrop-blur-xl flex items-center justify-between gap-3 shrink-0">
              <div className="flex items-center gap-2">
                <button
                  type="button"
                  onClick={() => setSettingsOpen(false)}
                  aria-label="Close settings"
                  className="min-h-[44px] min-w-[44px] -ml-2 flex items-center justify-center rounded-full hover:bg-black/5 text-[#0A0A0C]"
                >
                  <ArrowLeft className="w-5 h-5" />
                </button>
                <h2 className="font-display text-lg font-bold text-[#0A0A0C]">
                  Settings
                </h2>
              </div>

              <button
                type="button"
                disabled={saving}
                onClick={() => {
                  const formEl = document.getElementById(
                    'kodax-fullscreen-settings-form'
                  ) as HTMLFormElement | null;
                  formEl?.requestSubmit();
                }}
                className="min-h-[40px] px-5 rounded-full bg-[#0A0A0C] text-white text-sm font-bold hover:bg-zinc-800 disabled:opacity-50 transition-colors"
              >
                {saving ? 'Saving...' : 'Save'}
              </button>
            </div>

            {/* Scrollable Full-Page Personal Settings Body */}
            <form
              id="kodax-fullscreen-settings-form"
              onSubmit={handleSaveSettings}
              className="flex-1 overflow-y-auto px-4 sm:px-6 py-5"
            >
              <div className="max-w-xl mx-auto space-y-6 pb-12">
                {errorMsg && (
                  <div className="rounded-2xl bg-red-50 border border-red-200 px-4 py-3 text-sm font-medium text-red-700">
                    {errorMsg}
                  </div>
                )}

                {saveMessage && (
                  <div className="rounded-2xl bg-emerald-50 border border-emerald-200 px-4 py-3 text-sm font-semibold text-emerald-700 flex items-center gap-2">
                    <Check className="w-4 h-4" />
                    <span>{saveMessage}</span>
                  </div>
                )}

                <div className="space-y-4">
                  <h3 className="font-display text-lg font-bold text-[#0A0A0C]">
                    Personal Profile
                  </h3>

                  <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
                    <div>
                      <label className="block text-sm font-medium text-zinc-600 mb-1.5">
                        Display Name
                      </label>
                      <input
                        type="text"
                        required
                        maxLength={VALIDATION_LIMITS.DISPLAY_NAME_MAX}
                        value={displayName}
                        onChange={(e) => setDisplayName(e.target.value)}
                        className="w-full min-h-[46px] rounded-2xl bg-zinc-50 border border-black/10 px-3.5 text-base focus:outline-none focus:ring-2 focus:ring-[#0A0A0C]"
                      />
                    </div>

                    <div>
                      <label className="block text-sm font-medium text-zinc-600 mb-1.5">
                        Gamer Handle
                      </label>
                      <input
                        type="text"
                        required
                        maxLength={VALIDATION_LIMITS.HANDLE_MAX}
                        value={handle}
                        onChange={(e) => setHandle(e.target.value)}
                        className="w-full min-h-[46px] rounded-2xl bg-zinc-50 border border-black/10 px-3.5 text-base focus:outline-none focus:ring-2 focus:ring-[#0A0A0C]"
                      />
                    </div>

                    <div>
                      <label className="block text-sm font-medium text-zinc-600 mb-1.5">
                        Favorite Game
                      </label>
                      <input
                        type="text"
                        maxLength={50}
                        value={favoriteGame}
                        onChange={(e) => setFavoriteGame(e.target.value)}
                        placeholder="e.g. Free Fire, DLS 27, PUBG Mobile..."
                        className="w-full min-h-[46px] rounded-2xl bg-zinc-50 border border-black/10 px-3.5 text-base focus:outline-none focus:ring-2 focus:ring-[#0A0A0C]"
                      />
                    </div>

                    <div>
                      <label className="block text-sm font-medium text-zinc-600 mb-1.5">
                        Experience Level
                      </label>
                      <input
                        type="text"
                        maxLength={40}
                        value={experienceLevel}
                        onChange={(e) => setExperienceLevel(e.target.value)}
                        placeholder="e.g. Casual, Competitive..."
                        className="w-full min-h-[46px] rounded-2xl bg-zinc-50 border border-black/10 px-3.5 text-base focus:outline-none focus:ring-2 focus:ring-[#0A0A0C]"
                      />
                    </div>

                    <div>
                      <label className="block text-sm font-medium text-zinc-600 mb-1.5">
                        Play Style / Role
                      </label>
                      <input
                        type="text"
                        maxLength={60}
                        value={playStyle}
                        onChange={(e) => setPlayStyle(e.target.value)}
                        placeholder="e.g. Sniper, Rusher, IGL..."
                        className="w-full min-h-[46px] rounded-2xl bg-zinc-50 border border-black/10 px-3.5 text-base focus:outline-none focus:ring-2 focus:ring-[#0A0A0C]"
                      />
                    </div>

                    <div>
                      <label className="block text-sm font-medium text-zinc-600 mb-1.5">
                        Region / Server
                      </label>
                      <input
                        type="text"
                        maxLength={40}
                        value={region}
                        onChange={(e) => setRegion(e.target.value)}
                        placeholder="e.g. Tanzania, East Africa..."
                        className="w-full min-h-[46px] rounded-2xl bg-zinc-50 border border-black/10 px-3.5 text-base focus:outline-none focus:ring-2 focus:ring-[#0A0A0C]"
                      />
                    </div>
                  </div>

                  <div>
                    <label className="block text-sm font-medium text-zinc-600 mb-1.5">
                      Bio
                    </label>
                    <textarea
                      rows={3}
                      maxLength={VALIDATION_LIMITS.BIO_MAX}
                      value={bio}
                      onChange={(e) => setBio(e.target.value)}
                      placeholder="Tell gamers what you play..."
                      className="w-full rounded-2xl bg-zinc-50 border border-black/10 p-3.5 text-base focus:outline-none focus:ring-2 focus:ring-[#0A0A0C]"
                    />
                  </div>
                </div>

                <div className="pt-5 border-t border-black/10 space-y-4">
                  <h3 className="font-display text-lg font-bold text-[#0A0A0C]">
                    Stream & Notification Preferences
                  </h3>

                  <div>
                    <label className="block text-sm font-medium text-zinc-600 mb-1.5">
                      Default Live Stream Quality
                    </label>
                    <div className="grid grid-cols-3 gap-1.5 p-1 bg-zinc-100 rounded-2xl max-w-sm">
                      {(['Auto', '1080p60', '720p'] as const).map((q) => (
                        <button
                          key={q}
                          type="button"
                          onClick={() => setStreamQuality(q)}
                          className={`min-h-[40px] rounded-xl text-sm font-medium font-mono-nums transition-colors ${
                            streamQuality === q
                              ? 'bg-[#0A0A0C] text-white'
                              : 'text-zinc-600 hover:text-[#0A0A0C]'
                          }`}
                        >
                          {q}
                        </button>
                      ))}
                    </div>
                  </div>

                  <div className="space-y-2.5">
                    {(
                      [
                        {
                          label: 'Live stream alerts',
                          checked: liveNotifications,
                          toggle: () => setLiveNotifications((v) => !v),
                        },
                        {
                          label: 'Chat message notifications',
                          checked: communityMentions,
                          toggle: () => setCommunityMentions((v) => !v),
                        },
                        {
                          label: 'Show online status',
                          checked: showOnlineStatus,
                          toggle: () => setShowOnlineStatus((v) => !v),
                        },
                      ] as const
                    ).map((item) => (
                      <label
                        key={item.label}
                        className="flex items-center justify-between min-h-[48px] px-4 rounded-2xl bg-zinc-50 border border-black/5 cursor-pointer"
                      >
                        <span className="text-base text-[#0A0A0C]">{item.label}</span>
                        <input
                          type="checkbox"
                          checked={item.checked}
                          onChange={item.toggle}
                          className="w-4 h-4 accent-[#0A0A0C]"
                        />
                      </label>
                    ))}
                  </div>
                </div>

                {/* Direct Message Privacy */}
                <div className="pt-5 border-t border-black/10 space-y-3">
                  <div>
                    <h3 className="font-display text-lg font-bold text-[#0A0A0C]">
                      Direct Message Privacy
                    </h3>
                    <p className="text-xs text-zinc-500 mt-0.5">
                      Control who can start a new private message with you.
                    </p>
                  </div>

                  <div className="grid grid-cols-2 gap-2">
                    <button
                      type="button"
                      onClick={() => setDmPrivacy('everyone')}
                      className={`p-3.5 rounded-2xl border text-left transition-colors ${
                        dmPrivacy === 'everyone'
                          ? 'bg-[#0A0A0C] text-white border-[#0A0A0C]'
                          : 'bg-zinc-50 text-[#0A0A0C] border-black/10 hover:border-black/25'
                      }`}
                    >
                      <div className="flex items-center gap-2 font-bold text-sm">
                        <Users className="w-4 h-4" />
                        <span>Everyone</span>
                      </div>
                      <p
                        className={`text-xs mt-1 ${
                          dmPrivacy === 'everyone' ? 'text-white/75' : 'text-zinc-500'
                        }`}
                      >
                        Any Kodax gamer can DM you
                      </p>
                    </button>

                    <button
                      type="button"
                      onClick={() => setDmPrivacy('mutuals')}
                      className={`p-3.5 rounded-2xl border text-left transition-colors ${
                        dmPrivacy === 'mutuals'
                          ? 'bg-[#0A0A0C] text-white border-[#0A0A0C]'
                          : 'bg-zinc-50 text-[#0A0A0C] border-black/10 hover:border-black/25'
                      }`}
                    >
                      <div className="flex items-center gap-2 font-bold text-sm">
                        <Lock className="w-4 h-4" />
                        <span>Mutuals Only</span>
                      </div>
                      <p
                        className={`text-xs mt-1 ${
                          dmPrivacy === 'mutuals' ? 'text-white/75' : 'text-zinc-500'
                        }`}
                      >
                        Only gamers who follow each other
                      </p>
                    </button>
                  </div>
                </div>

                {/* Account Actions: Save & Logout */}
                <div className="pt-5 border-t border-black/10 space-y-3">
                  <button
                    type="submit"
                    disabled={saving}
                    className="w-full min-h-[50px] rounded-full bg-[#0A0A0C] text-white text-base font-bold hover:bg-zinc-800 disabled:opacity-50 transition-colors"
                  >
                    {saving ? 'Saving...' : 'Save Settings'}
                  </button>

                  <button
                    type="button"
                    onClick={() => {
                      setSettingsOpen(false);
                      void signOutUser();
                    }}
                    className="w-full min-h-[50px] rounded-full bg-red-50 hover:bg-red-100 border border-red-200 text-red-700 text-base font-bold flex items-center justify-center gap-2 transition-colors"
                  >
                    <LogOut className="w-4 h-4" />
                    <span>Log Out</span>
                  </button>
                </div>
              </div>
            </form>
          </motion.div>
        )}
      </AnimatePresence>

      {/* Post Detail Modal when tapping a TikTok grid tile */}
      <AnimatePresence>
        {selectedPost && (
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
              className="w-full sm:max-w-md bg-white rounded-t-3xl sm:rounded-3xl overflow-hidden shadow-2xl"
            >
              <div className="px-4 py-3.5 flex items-center justify-between border-b border-black/5">
                <div>
                  <span className="font-display text-base font-bold text-[#0A0A0C]">
                    @{selectedPost.authorHandle}
                  </span>
                  <span className="text-sm text-zinc-500 ml-2 font-mono-nums">
                    {selectedPost.gameTag} · {formatRelativeTime(selectedPost.createdAtMs)}
                  </span>
                </div>
                <button
                  type="button"
                  onClick={() => setSelectedPost(null)}
                  aria-label="Close post"
                  className="min-h-[44px] min-w-[44px] flex items-center justify-center rounded-full hover:bg-black/5"
                >
                  <X className="w-5 h-5" />
                </button>
              </div>

              {selectedPost.type === 'image' && selectedPost.mediaUrl && (
                <div className="aspect-square bg-zinc-100">
                  <img
                    src={selectedPost.mediaUrl}
                    alt={selectedPost.content}
                    referrerPolicy="no-referrer"
                    className="w-full h-full object-cover"
                  />
                </div>
              )}

              {selectedPost.type === 'video' &&
                (selectedPost.mediaUrl || (selectedPost.mediaChunkCount ?? 0) > 0) && (
                  <div className="aspect-video bg-[#0A0A0C]">
                    <FeedVideoPlayer
                      postId={selectedPost.id}
                      mediaUrl={selectedPost.mediaUrl}
                      mediaChunkCount={selectedPost.mediaChunkCount}
                      className="w-full h-full object-cover"
                    />
                  </div>
                )}

              <div className="p-5 space-y-2">
                <p className="text-base text-[#0A0A0C] leading-relaxed whitespace-pre-wrap">
                  {selectedPost.content}
                </p>
                <div className="text-sm text-zinc-500 font-mono-nums pt-1">
                  {selectedPost.likeCount} likes · {selectedPost.commentCount} comments
                </div>
              </div>
            </motion.div>
          </motion.div>
        )}
      </AnimatePresence>

      {/* Followers / Following Modal */}
      <AnimatePresence>
        {followListTab && (
          <motion.div
            initial={{ opacity: 0 }}
            animate={{ opacity: 1 }}
            exit={{ opacity: 0 }}
            onClick={() => setFollowListTab(null)}
            className="fixed inset-0 z-50 bg-black/55 backdrop-blur-sm flex items-end sm:items-center justify-center p-0 sm:p-4"
          >
            <motion.div
              initial={{ y: 40, opacity: 0 }}
              animate={{ y: 0, opacity: 1 }}
              exit={{ y: 40, opacity: 0 }}
              transition={{ duration: 0.18, ease: [0.16, 1, 0.3, 1] }}
              onClick={(e) => e.stopPropagation()}
              className="w-full sm:max-w-md max-h-[82dvh] flex flex-col bg-white rounded-t-3xl sm:rounded-3xl overflow-hidden shadow-2xl"
            >
              <div className="px-4 py-3 border-b border-black/10 flex items-center justify-between gap-2 shrink-0">
                <div className="grid grid-cols-2 gap-1 p-1 bg-zinc-100 rounded-xl flex-1">
                  <button
                    type="button"
                    onClick={() => setFollowListTab('followers')}
                    className={`min-h-[38px] rounded-lg text-xs font-bold transition-colors ${
                      followListTab === 'followers'
                        ? 'bg-[#0A0A0C] text-white'
                        : 'text-zinc-600 hover:text-[#0A0A0C]'
                    }`}
                  >
                    Followers ({followers.length})
                  </button>
                  <button
                    type="button"
                    onClick={() => setFollowListTab('following')}
                    className={`min-h-[38px] rounded-lg text-xs font-bold transition-colors ${
                      followListTab === 'following'
                        ? 'bg-[#0A0A0C] text-white'
                        : 'text-zinc-600 hover:text-[#0A0A0C]'
                    }`}
                  >
                    Following ({following.length})
                  </button>
                </div>
                <button
                  type="button"
                  onClick={() => setFollowListTab(null)}
                  aria-label="Close list"
                  className="min-h-[40px] min-w-[40px] flex items-center justify-center rounded-full hover:bg-black/5 text-zinc-600 shrink-0"
                >
                  <X className="w-5 h-5" />
                </button>
              </div>

              {followNotice && (
                <div className="mx-4 mt-3 px-3.5 py-2.5 rounded-2xl bg-amber-50 border border-amber-200 text-xs font-medium text-amber-900">
                  {followNotice}
                </div>
              )}

              <div className="flex-1 overflow-y-auto divide-y divide-black/5 px-4 py-2 no-scrollbar">
                {(followListTab === 'followers' ? followers : following).length === 0 ? (
                  <div className="py-12 text-center space-y-1.5">
                    <Users className="w-8 h-8 mx-auto text-zinc-300" />
                    <p className="font-display text-base font-bold text-[#0A0A0C]">
                      {followListTab === 'followers'
                        ? 'No followers yet'
                        : 'Not following anyone yet'}
                    </p>
                    <p className="text-xs text-zinc-500">
                      {followListTab === 'followers'
                        ? 'Share clips and join live streams so gamers discover your profile.'
                        : 'Tap Follow on creators in Home or Live to see them in your Following feed.'}
                    </p>
                  </div>
                ) : (
                  (followListTab === 'followers' ? followers : following).map((person) => {
                    const isFollowingPerson = followingIdSet.has(person.uid);
                    const isFollowerPerson = followerIdSet.has(person.uid);
                    const isMutual = isFollowingPerson && isFollowerPerson;

                    return (
                      <div
                        key={person.uid}
                        className="py-3 flex items-center justify-between gap-2.5"
                      >
                        <div className="flex items-center gap-3 min-w-0">
                          {person.avatarUrl ? (
                            <button
                              type="button"
                              onClick={() =>
                                setLightboxImage({
                                  url: person.avatarUrl!,
                                  label: person.displayName,
                                })
                              }
                              aria-label={`View ${person.displayName} profile picture`}
                              className="w-11 h-11 rounded-full bg-[#0A0A0C] text-white flex items-center justify-center text-xs font-bold shrink-0 overflow-hidden cursor-zoom-in"
                            >
                              <img
                                src={person.avatarUrl}
                                alt={person.displayName}
                                referrerPolicy="no-referrer"
                                className="w-full h-full object-cover"
                              />
                            </button>
                          ) : (
                            <div className="w-11 h-11 rounded-full bg-[#0A0A0C] text-white flex items-center justify-center text-xs font-bold shrink-0 overflow-hidden">
                              {person.displayName.slice(0, 2).toUpperCase()}
                            </div>
                          )}
                          <div className="min-w-0">
                            <div className="flex items-center gap-1.5 min-w-0">
                              <p className="font-display text-sm font-bold text-[#0A0A0C] truncate">
                                {person.displayName}
                              </p>
                              {isMutual && (
                                <span className="px-2 py-0.5 rounded-full bg-emerald-100 text-emerald-800 text-[10px] font-bold shrink-0">
                                  Mutual
                                </span>
                              )}
                            </div>
                            <p className="text-xs text-zinc-500 truncate">@{person.handle}</p>
                          </div>
                        </div>

                        <div className="flex items-center gap-1.5 shrink-0">
                          {onStartDirectChat && (
                            <button
                              type="button"
                              onClick={() => void handleMessageFromFollowList(person)}
                              aria-label={`Message ${person.displayName}`}
                              className="w-9 h-9 rounded-full bg-zinc-100 hover:bg-zinc-200 text-[#0A0A0C] flex items-center justify-center transition-colors"
                            >
                              <MessageCircle className="w-4 h-4" />
                            </button>
                          )}
                          <button
                            type="button"
                            disabled={followBusyUid === person.uid}
                            onClick={() => void handleToggleFollow(person)}
                            className={`min-h-[36px] px-3.5 rounded-full text-xs font-bold flex items-center gap-1 transition-colors disabled:opacity-50 ${
                              isFollowingPerson
                                ? 'bg-zinc-100 hover:bg-zinc-200 text-[#0A0A0C]'
                                : 'bg-[#0A0A0C] hover:bg-zinc-800 text-white'
                            }`}
                          >
                            {isFollowingPerson ? (
                              <>
                                <UserCheck className="w-3.5 h-3.5" />
                                <span>Following</span>
                              </>
                            ) : (
                              <>
                                <UserPlus className="w-3.5 h-3.5" />
                                <span>{isFollowerPerson ? 'Follow Back' : 'Follow'}</span>
                              </>
                            )}
                          </button>
                        </div>
                      </div>
                    );
                  })
                )}
              </div>
            </motion.div>
          </motion.div>
        )}
      </AnimatePresence>

      {/* Fullscreen Avatar / Cover Preview Lightbox */}
      <AnimatePresence>
        {lightboxImage && (
          <motion.div
            initial={{ opacity: 0 }}
            animate={{ opacity: 1 }}
            exit={{ opacity: 0 }}
            onClick={() => setLightboxImage(null)}
            className="fixed inset-0 z-[70] bg-black/95 flex flex-col items-center justify-center p-4"
          >
            <button
              type="button"
              onClick={() => setLightboxImage(null)}
              aria-label="Close image preview"
              className="absolute top-4 right-4 w-10 h-10 rounded-full bg-white/15 hover:bg-white/25 text-white flex items-center justify-center"
            >
              <X className="w-5 h-5" />
            </button>
            <img
              src={lightboxImage.url}
              alt={lightboxImage.label}
              referrerPolicy="no-referrer"
              onClick={(e) => e.stopPropagation()}
              className="max-w-full max-h-[82dvh] object-contain rounded-2xl shadow-2xl"
            />
            <p className="mt-3 text-sm font-semibold text-white/85">{lightboxImage.label}</p>
          </motion.div>
        )}
      </AnimatePresence>
    </div>
  );
}
