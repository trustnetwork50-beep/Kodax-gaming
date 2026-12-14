/**
 * @license
 * SPDX-License-Identifier: Apache-2.0
 */

import React, { useEffect, useState } from 'react';
import { onAuthStateChanged, User } from 'firebase/auth';
import {
  collection,
  deleteDoc,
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
  writeBatch,
} from 'firebase/firestore';
import {
  ArrowLeft,
  Bell,
  CheckCheck,
  Gamepad2,
  Heart,
  LogIn,
  MessageCircle,
  Radio,
  Sparkles,
  Trash2,
  X,
} from 'lucide-react';
import { AnimatePresence, motion } from 'motion/react';
import { ArenaView } from './components/ArenaView';
import { CommunityView } from './components/CommunityView';
import { ErrorBoundary } from './components/ErrorBoundary';
import { FloatingNav } from './components/FloatingNav';
import { HomeFeedView } from './components/HomeFeedView';
import { LiveView } from './components/LiveView';
import { ProfileView } from './components/ProfileView';
import { ensureStarterContentOnFirstSignIn, GENERATED_ASSETS } from './data/starterData';
import {
  auth,
  db,
  handleFirestoreError,
  OperationType,
  signInWithGoogle,
} from './firebase';
import {
  GamerDirectoryEntry,
  LiveStream,
  NavTab,
  UserNotification,
  UserProfile,
  VALIDATION_LIMITS,
} from './types';
import { formatRelativeTime } from './utils/media';

const ONBOARDING_GAMES = [
  'Free Fire',
  'PUBG Mobile',
  'eFootball',
  'FC Mobile',
  'COD Mobile',
  'Valorant',
  'Apex Legends',
  'Tekken 8',
];

const EXPERIENCE_LEVELS = [
  'Casual',
  'Intermediate',
  'Competitive',
  'Pro / Streamer',
];

const PLAY_STYLES = [
  'Rusher / Fragger',
  'Sniper',
  'IGL / Captain',
  'Support',
  'All-Rounder',
];

function makeSafeHandle(user: User): string {
  const base = (user.displayName || user.email?.split('@')[0] || 'player')
    .toLowerCase()
    .replace(/[^a-z0-9_.\-]/g, '')
    .slice(0, 24);
  const suffix = user.uid.slice(0, 4).toLowerCase();
  const combined = `${base || 'player'}_${suffix}`;
  return combined.slice(0, VALIDATION_LIMITS.HANDLE_MAX);
}

function KodaxApp() {
  const [activeTab, setActiveTab] = useState<NavTab>('home');
  const [authUser, setAuthUser] = useState<User | null>(null);
  const [authReady, setAuthReady] = useState(false);
  const [profile, setProfile] = useState<UserProfile | null>(null);
  const [authModalOpen, setAuthModalOpen] = useState(false);
  const [authBusy, setAuthBusy] = useState(false);
  const [authError, setAuthError] = useState<string | null>(null);
  const [requestedStreamId, setRequestedStreamId] = useState<string | null>(null);
  const [requestedDmUser, setRequestedDmUser] = useState<GamerDirectoryEntry | null>(null);

  // Full-screen notifications page state
  const [notificationsOpen, setNotificationsOpen] = useState(false);
  const [notifications, setNotifications] = useState<UserNotification[]>([]);
  const [liveAlerts, setLiveAlerts] = useState<LiveStream[]>([]);

  // Post-signup gamer onboarding questionnaire state
  const [onboardingOpen, setOnboardingOpen] = useState(false);
  const [obGame, setObGame] = useState('');
  const [obExperience, setObExperience] = useState('');
  const [obPlayStyle, setObPlayStyle] = useState('');
  const [obRegion, setObRegion] = useState('');
  const [obBio, setObBio] = useState('');
  const [obSaving, setObSaving] = useState(false);
  const [obError, setObError] = useState<string | null>(null);

  useEffect(() => {
    const unsubscribe = onAuthStateChanged(auth, async (user) => {
      setAuthUser(user);
      setAuthReady(true);

      if (!user) {
        setProfile(null);
        setOnboardingOpen(false);
        return;
      }

      const userRef = doc(db, 'users', user.uid);
      try {
        const snap = await getDoc(userRef);
        if (snap.exists()) {
          const data = snap.data();
          const onboardingDone =
            typeof data.onboardingCompleted === 'boolean' ? data.onboardingCompleted : true;
          const loadedProfile: UserProfile = {
            uid: user.uid,
            displayName: String(data.displayName || user.displayName || 'Kodax Player'),
            handle: String(data.handle || makeSafeHandle(user)),
            bio: data.bio ? String(data.bio) : '',
            avatarUrl: data.avatarUrl ? String(data.avatarUrl) : undefined,
            coverUrl: data.coverUrl ? String(data.coverUrl) : undefined,
            favoriteGame: data.favoriteGame ? String(data.favoriteGame) : '',
            region: data.region ? String(data.region) : '',
            experienceLevel: data.experienceLevel ? String(data.experienceLevel) : '',
            playStyle: data.playStyle ? String(data.playStyle) : '',
            onboardingCompleted: onboardingDone,
          };
          setProfile(loadedProfile);
          if (!onboardingDone) {
            setObGame(loadedProfile.favoriteGame || '');
            setObExperience(loadedProfile.experienceLevel || '');
            setObPlayStyle(loadedProfile.playStyle || '');
            setObRegion(loadedProfile.region || '');
            setObBio(loadedProfile.bio || '');
            setOnboardingOpen(true);
          }

          const dirPayload: Record<string, unknown> = {
            uid: user.uid,
            displayName: loadedProfile.displayName,
            handle: loadedProfile.handle,
            searchable: true,
            updatedAt: serverTimestamp(),
          };
          if (loadedProfile.favoriteGame) {
            dirPayload.favoriteGame = loadedProfile.favoriteGame;
          }
          if (
            loadedProfile.avatarUrl &&
            loadedProfile.avatarUrl.length <= VALIDATION_LIMITS.MEDIA_URL_MAX
          ) {
            dirPayload.avatarUrl = loadedProfile.avatarUrl;
          }
          void setDoc(doc(db, 'gamerDirectory', user.uid), dirPayload, { merge: true }).catch(
            () => {}
          );
        } else {
          // Brand new user: keep bio, favoriteGame, region, experienceLevel, playStyle blank
          // and prompt the gamer onboarding questionnaire right after sign-up.
          const safeName = (user.displayName || 'Kodax Player').slice(
            0,
            VALIDATION_LIMITS.DISPLAY_NAME_MAX
          );
          const safeHandle = makeSafeHandle(user);
          const initialProfile: Record<string, unknown> = {
            uid: user.uid,
            displayName: safeName,
            handle: safeHandle,
            bio: '',
            coverUrl: GENERATED_ASSETS.profileCover,
            favoriteGame: '',
            region: '',
            experienceLevel: '',
            playStyle: '',
            onboardingCompleted: false,
            createdAt: serverTimestamp(),
            updatedAt: serverTimestamp(),
          };
          if (user.photoURL && user.photoURL.length <= VALIDATION_LIMITS.MEDIA_URL_MAX) {
            initialProfile.avatarUrl = user.photoURL;
          }

          await setDoc(userRef, initialProfile);

          const dirPayload: Record<string, unknown> = {
            uid: user.uid,
            displayName: safeName,
            handle: safeHandle,
            searchable: true,
            updatedAt: serverTimestamp(),
          };
          if (user.photoURL && user.photoURL.length <= VALIDATION_LIMITS.MEDIA_URL_MAX) {
            dirPayload.avatarUrl = user.photoURL;
          }
          await setDoc(doc(db, 'gamerDirectory', user.uid), dirPayload, { merge: true });

          setProfile({
            uid: user.uid,
            displayName: safeName,
            handle: safeHandle,
            bio: '',
            avatarUrl: user.photoURL || undefined,
            coverUrl: GENERATED_ASSETS.profileCover,
            favoriteGame: '',
            region: '',
            experienceLevel: '',
            playStyle: '',
            onboardingCompleted: false,
          });
          setObGame('');
          setObExperience('');
          setObPlayStyle('');
          setObRegion('');
          setObBio('');
          setOnboardingOpen(true);

          void ensureStarterContentOnFirstSignIn(user.uid, safeName, safeHandle);
        }
      } catch (error) {
        handleFirestoreError(error, OperationType.GET, `users/${user.uid}`);
      }
    });

    return unsubscribe;
  }, []);

  // Subscribe to personal activity notifications
  useEffect(() => {
    if (!authUser) {
      setNotifications([]);
      return;
    }

    const notifQuery = query(
      collection(db, 'users', authUser.uid, 'notifications'),
      orderBy('createdAt', 'desc'),
      limit(40)
    );

    const unsubscribe = onSnapshot(
      notifQuery,
      (snap) => {
        const list: UserNotification[] = snap.docs.map((d) => {
          const data = d.data();
          return {
            id: d.id,
            recipientId: String(data.recipientId || authUser.uid),
            actorId: String(data.actorId || ''),
            actorName: String(data.actorName || 'Player'),
            actorHandle: String(data.actorHandle || 'kodax'),
            actorAvatar: data.actorAvatar ? String(data.actorAvatar) : undefined,
            type: (data.type as UserNotification['type']) || 'like',
            postId: data.postId ? String(data.postId) : undefined,
            snippet: data.snippet ? String(data.snippet) : undefined,
            read: Boolean(data.read),
            createdAtMs:
              data.createdAt && typeof data.createdAt.toMillis === 'function'
                ? data.createdAt.toMillis()
                : Date.now(),
          };
        });
        setNotifications(list);
      },
      (error) => {
        handleFirestoreError(error, OperationType.LIST, `users/${authUser.uid}/notifications`);
      }
    );

    return unsubscribe;
  }, [authUser]);

  // Subscribe to active public live streams for live notifications
  useEffect(() => {
    const q = query(
      collection(db, 'streams'),
      where('visibility', '==', 'public'),
      limit(15)
    );
    const unsub = onSnapshot(
      q,
      (snap) => {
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
            };
          })
          .filter((s) => s.isLive && (!authUser || s.hostId !== authUser.uid));
        setLiveAlerts(active);
      },
      () => {}
    );
    return unsub;
  }, [authUser]);

  const handleGoogleSignIn = async () => {
    setAuthError(null);
    setAuthBusy(true);
    try {
      await signInWithGoogle();
      setAuthModalOpen(false);
    } catch (err) {
      setAuthError(
        err instanceof Error ? err.message : 'Unable to sign in with Google.'
      );
    } finally {
      setAuthBusy(false);
    }
  };

  const handleCompleteOnboarding = async (skip = false) => {
    if (!authUser || !profile) return;
    setObError(null);

    const cleanGame = skip ? profile.favoriteGame || '' : obGame.trim().slice(0, 50);
    const cleanExp = skip ? profile.experienceLevel || '' : obExperience.trim().slice(0, 40);
    const cleanStyle = skip ? profile.playStyle || '' : obPlayStyle.trim().slice(0, 60);
    const cleanRegion = skip ? profile.region || '' : obRegion.trim().slice(0, 40);
    const cleanBio = skip ? profile.bio || '' : obBio.trim().slice(0, VALIDATION_LIMITS.BIO_MAX);

    if (!skip && !cleanGame) {
      setObError('Choose at least your favorite game or tap Skip for now.');
      return;
    }

    setObSaving(true);
    try {
      await updateDoc(doc(db, 'users', authUser.uid), {
        favoriteGame: cleanGame,
        experienceLevel: cleanExp,
        playStyle: cleanStyle,
        region: cleanRegion,
        bio: cleanBio,
        onboardingCompleted: true,
        updatedAt: serverTimestamp(),
      });

      const dirPayload: Record<string, unknown> = {
        uid: authUser.uid,
        displayName: profile.displayName,
        handle: profile.handle,
        searchable: true,
        updatedAt: serverTimestamp(),
      };
      if (cleanGame) dirPayload.favoriteGame = cleanGame;
      if (profile.avatarUrl && profile.avatarUrl.length <= VALIDATION_LIMITS.MEDIA_URL_MAX) {
        dirPayload.avatarUrl = profile.avatarUrl;
      }
      await setDoc(doc(db, 'gamerDirectory', authUser.uid), dirPayload, { merge: true });

      setProfile({
        ...profile,
        favoriteGame: cleanGame,
        experienceLevel: cleanExp,
        playStyle: cleanStyle,
        region: cleanRegion,
        bio: cleanBio,
        onboardingCompleted: true,
      });
      setOnboardingOpen(false);
    } catch (error) {
      handleFirestoreError(error, OperationType.UPDATE, `users/${authUser.uid}`);
    } finally {
      setObSaving(false);
    }
  };

  const handleMarkAllRead = async () => {
    if (!authUser) return;
    const unread = notifications.filter((n) => !n.read);
    if (unread.length === 0) return;

    try {
      const batch = writeBatch(db);
      unread.slice(0, 40).forEach((n) => {
        batch.update(doc(db, 'users', authUser.uid, 'notifications', n.id), {
          read: true,
        });
      });
      await batch.commit();
    } catch (error) {
      handleFirestoreError(error, OperationType.UPDATE, `users/${authUser.uid}/notifications`);
    }
  };

  const handleNotificationTap = async (notif: UserNotification) => {
    if (authUser && !notif.read) {
      void updateDoc(doc(db, 'users', authUser.uid, 'notifications', notif.id), {
        read: true,
      }).catch(() => {});
    }
    setNotificationsOpen(false);
    if (notif.type === 'live') {
      setActiveTab('live');
    } else if (notif.type === 'message') {
      setActiveTab('community');
    } else {
      setActiveTab('home');
    }
  };

  const handleDeleteNotification = async (notifId: string) => {
    if (!authUser) return;
    try {
      await deleteDoc(doc(db, 'users', authUser.uid, 'notifications', notifId));
    } catch (error) {
      handleFirestoreError(
        error,
        OperationType.DELETE,
        `users/${authUser.uid}/notifications/${notifId}`
      );
    }
  };

  const unreadCount = notifications.filter((n) => !n.read).length;
  const totalAlertBadge = unreadCount + (liveAlerts.length > 0 && unreadCount === 0 ? 0 : 0);
  const isLiveFullscreen = activeTab === 'live';

  return (
    <div
      className={`min-h-dvh transition-colors duration-200 ${
        isLiveFullscreen
          ? 'bg-[#0A0A0C]'
          : 'kodax-canvas-bg text-[#0A0A0C]'
      }`}
    >
      {/* Compact Sticky Top Bar (omitted on full-screen Live view) */}
      {!isLiveFullscreen && (
        <header className="sticky top-0 z-30 border-x-0 border-t-0 rounded-none glass-surface transition-colors duration-200">
          <div className="max-w-5xl mx-auto px-4 h-14 flex items-center justify-between gap-4">
            {/* Brand Wordmark */}
            <button
              type="button"
              onClick={() => setActiveTab('home')}
              className="font-display text-2xl font-extrabold tracking-tight whitespace-nowrap shrink-0 text-[#0A0A0C]"
            >
              Kodax
            </button>

            {/* Desktop Text Navigation Links */}
            <nav
              aria-label="Desktop navigation"
              className="hidden md:flex items-center gap-6 text-base font-medium text-zinc-500"
            >
              {(
                [
                  { id: 'home', label: 'Home' },
                  { id: 'arena', label: 'Arena' },
                  { id: 'live', label: 'Live' },
                  { id: 'community', label: 'Chats' },
                  { id: 'profile', label: 'Profile' },
                ] as { id: NavTab; label: string }[]
              ).map((item) => (
                <button
                  key={item.id}
                  type="button"
                  onClick={() => setActiveTab(item.id)}
                  className={`whitespace-nowrap shrink-0 transition-colors ${
                    activeTab === item.id
                      ? 'text-[#0A0A0C] font-bold'
                      : 'hover:text-[#0A0A0C]'
                  }`}
                >
                  {item.label}
                </button>
              ))}
            </nav>

            {/* Notifications Bell + Profile / Sign In */}
            <div className="flex items-center gap-2 shrink-0">
              <button
                type="button"
                onClick={() => setNotificationsOpen(true)}
                aria-label="Notifications"
                className="relative min-h-[42px] min-w-[42px] rounded-full hover:bg-black/5 text-[#0A0A0C] flex items-center justify-center transition-colors"
              >
                <Bell className="w-5 h-5" />
                {(unreadCount > 0 || liveAlerts.length > 0) && (
                  <span
                    className={`absolute top-1.5 right-1.5 min-w-[16px] h-[16px] px-1 rounded-full text-[10px] font-bold flex items-center justify-center font-mono-nums ${
                      unreadCount > 0 ? 'bg-red-600 text-white' : 'bg-[#0A0A0C] text-white'
                    }`}
                  >
                    {unreadCount > 0
                      ? unreadCount > 9
                        ? '9+'
                        : unreadCount
                      : totalAlertBadge || ''}
                  </span>
                )}
              </button>

              {!authReady ? (
                <div className="w-20 h-9 rounded-full animate-pulse bg-zinc-100" />
              ) : authUser && profile ? (
                <button
                  type="button"
                  onClick={() => setActiveTab('profile')}
                  className="min-h-[40px] pl-1.5 pr-3.5 py-1 rounded-full text-sm font-semibold flex items-center gap-2 transition-colors whitespace-nowrap bg-[#0A0A0C] text-white hover:bg-zinc-800"
                >
                  <span className="w-7 h-7 rounded-full bg-white text-[#0A0A0C] flex items-center justify-center text-xs font-bold overflow-hidden">
                    {profile.avatarUrl ? (
                      <img
                        src={profile.avatarUrl}
                        alt={profile.displayName}
                        referrerPolicy="no-referrer"
                        className="w-full h-full object-cover"
                      />
                    ) : (
                      profile.displayName.slice(0, 2).toUpperCase()
                    )}
                  </span>
                  <span className="max-w-[96px] truncate">{profile.displayName}</span>
                </button>
              ) : (
                <button
                  type="button"
                  onClick={() => setAuthModalOpen(true)}
                  className="min-h-[40px] px-4 py-1.5 rounded-full text-sm font-semibold transition-colors whitespace-nowrap bg-[#0A0A0C] text-white hover:bg-zinc-800"
                >
                  Sign In
                </button>
              )}
            </div>
          </div>
        </header>
      )}

      {/* Active Destination View */}
      <main>
        {activeTab === 'home' && (
          <HomeFeedView
            currentUserId={authUser?.uid || null}
            profile={profile}
            onRequireAuth={() => setAuthModalOpen(true)}
            onNavigateLive={() => setActiveTab('live')}
            onStartDirectChat={(gamer) => {
              setRequestedDmUser(gamer);
              setActiveTab('community');
            }}
          />
        )}
        {activeTab === 'arena' && <ArenaView />}
        {activeTab === 'live' && (
          <LiveView
            currentUserId={authUser?.uid || null}
            profile={profile}
            onRequireAuth={() => setAuthModalOpen(true)}
            onExitLive={() => setActiveTab('home')}
            onStartDirectChat={(gamer) => {
              setRequestedDmUser(gamer);
              setActiveTab('community');
            }}
            requestedStreamId={requestedStreamId}
          />
        )}
        {activeTab === 'community' && (
          <CommunityView
            currentUserId={authUser?.uid || null}
            profile={profile}
            onRequireAuth={() => setAuthModalOpen(true)}
            onWatchStream={(streamId) => {
              setRequestedStreamId(streamId);
              setActiveTab('live');
            }}
            requestedDmUser={requestedDmUser}
            onClearRequestedDmUser={() => setRequestedDmUser(null)}
          />
        )}
        {activeTab === 'profile' && (
          <ProfileView
            currentUserId={authUser?.uid || null}
            profile={profile}
            onRequireAuth={() => setAuthModalOpen(true)}
            onProfileUpdated={(updated) => setProfile(updated)}
          />
        )}
      </main>

      {/* Bottom Navigation Bar (hidden during Live view to maximize broadcast space) */}
      {!isLiveFullscreen && (
        <FloatingNav
          activeTab={activeTab}
          onChange={setActiveTab}
          isLiveFullscreen={false}
        />
      )}

      {/* Full-Screen Notifications Page */}
      <AnimatePresence>
        {notificationsOpen && (
          <motion.div
            initial={{ opacity: 0, y: 20 }}
            animate={{ opacity: 1, y: 0 }}
            exit={{ opacity: 0, y: 20 }}
            transition={{ duration: 0.18, ease: [0.16, 1, 0.3, 1] }}
            className="fixed inset-0 z-50 bg-white flex flex-col w-full h-dvh overflow-hidden"
          >
            <div className="h-14 px-4 border-b border-black/10 bg-white/95 backdrop-blur-xl flex items-center justify-between gap-3 shrink-0">
              <div className="flex items-center gap-2">
                <button
                  type="button"
                  onClick={() => setNotificationsOpen(false)}
                  aria-label="Close notifications"
                  className="min-h-[44px] min-w-[44px] -ml-2 flex items-center justify-center rounded-full hover:bg-black/5 text-[#0A0A0C]"
                >
                  <ArrowLeft className="w-5 h-5" />
                </button>
                <h2 className="font-display text-lg font-bold text-[#0A0A0C]">
                  Notifications
                </h2>
              </div>

              {authUser && unreadCount > 0 && (
                <button
                  type="button"
                  onClick={() => void handleMarkAllRead()}
                  className="min-h-[38px] px-3.5 rounded-full bg-zinc-100 hover:bg-zinc-200 text-xs font-bold text-[#0A0A0C] flex items-center gap-1.5 transition-colors"
                >
                  <CheckCheck className="w-4 h-4" />
                  <span>Mark all read</span>
                </button>
              )}
            </div>

            <div className="flex-1 overflow-y-auto px-4 py-4">
              <div className="max-w-xl mx-auto space-y-6 pb-10">
                {/* Active Live Streams */}
                {liveAlerts.length > 0 && (
                  <div className="space-y-2.5">
                    <p className="text-xs font-bold uppercase tracking-wider text-zinc-500">
                      Live Now
                    </p>
                    <div className="space-y-2">
                      {liveAlerts.map((stream) => (
                        <button
                          key={stream.id}
                          type="button"
                          onClick={() => {
                            setNotificationsOpen(false);
                            setRequestedStreamId(stream.id);
                            setActiveTab('live');
                          }}
                          className="w-full p-3.5 rounded-2xl bg-zinc-950 text-white flex items-center justify-between gap-3 text-left hover:bg-zinc-900 transition-colors"
                        >
                          <div className="flex items-center gap-3 min-w-0">
                            <div className="w-10 h-10 rounded-full bg-red-600/20 border border-red-500/40 text-red-400 flex items-center justify-center shrink-0">
                              <Radio className="w-5 h-5" />
                            </div>
                            <div className="min-w-0">
                              <p className="text-sm font-bold truncate">
                                @{stream.hostHandle} is LIVE
                              </p>
                              <p className="text-xs text-zinc-400 truncate">
                                {stream.title} · {stream.gameTitle}
                              </p>
                            </div>
                          </div>
                          <span className="px-3 py-1 rounded-full bg-red-600 text-white text-xs font-bold shrink-0">
                            Watch
                          </span>
                        </button>
                      ))}
                    </div>
                  </div>
                )}

                {/* Activity Notifications */}
                <div className="space-y-2.5">
                  <p className="text-xs font-bold uppercase tracking-wider text-zinc-500">
                    Activity
                  </p>

                  {!authUser ? (
                    <div className="rounded-3xl bg-zinc-50 border border-black/10 p-8 text-center space-y-3">
                      <Bell className="w-8 h-8 mx-auto text-zinc-400" />
                      <p className="font-display text-base font-bold text-[#0A0A0C]">
                        Sign in for personal alerts
                      </p>
                      <p className="text-sm text-zinc-500">
                        Get notified when gamers like or reply to your posts.
                      </p>
                      <button
                        type="button"
                        onClick={() => {
                          setNotificationsOpen(false);
                          setAuthModalOpen(true);
                        }}
                        className="min-h-[44px] px-6 rounded-full bg-[#0A0A0C] text-white text-sm font-bold hover:bg-zinc-800"
                      >
                        Sign In
                      </button>
                    </div>
                  ) : notifications.length === 0 ? (
                    <div className="rounded-3xl bg-zinc-50 border border-black/10 p-10 text-center space-y-2">
                      <Bell className="w-8 h-8 mx-auto text-zinc-400" />
                      <p className="font-display text-base font-bold text-[#0A0A0C]">
                        No notifications yet
                      </p>
                      <p className="text-sm text-zinc-500">
                        Likes and comments on your posts will show up here in real time.
                      </p>
                    </div>
                  ) : (
                    <div className="divide-y divide-black/5 rounded-3xl border border-black/10 overflow-hidden bg-white">
                      {notifications.map((notif) => (
                        <div
                          key={notif.id}
                          className={`flex items-center gap-3 px-4 py-3.5 transition-colors ${
                            notif.read ? 'bg-white' : 'bg-zinc-50'
                          }`}
                        >
                          <button
                            type="button"
                            onClick={() => void handleNotificationTap(notif)}
                            className="flex-1 min-w-0 flex items-start gap-3 text-left"
                          >
                            <div className="relative w-11 h-11 rounded-full bg-[#0A0A0C] text-white flex items-center justify-center text-xs font-bold shrink-0 overflow-hidden">
                              {notif.actorAvatar ? (
                                <img
                                  src={notif.actorAvatar}
                                  alt={notif.actorName}
                                  referrerPolicy="no-referrer"
                                  className="w-full h-full object-cover"
                                />
                              ) : (
                                notif.actorName.slice(0, 2).toUpperCase()
                              )}
                              <span className="absolute -bottom-0.5 -right-0.5 w-5 h-5 rounded-full bg-white border border-black/10 flex items-center justify-center">
                                {notif.type === 'like' ? (
                                  <Heart className="w-3 h-3 text-red-600" fill="currentColor" />
                                ) : notif.type === 'comment' ? (
                                  <MessageCircle className="w-3 h-3 text-[#0A0A0C]" />
                                ) : (
                                  <Radio className="w-3 h-3 text-red-600" />
                                )}
                              </span>
                            </div>

                            <div className="flex-1 min-w-0">
                              <p className="text-sm text-[#0A0A0C] leading-snug">
                                <span className="font-bold">@{notif.actorHandle}</span>{' '}
                                <span className="text-zinc-600">
                                  {notif.type === 'like'
                                    ? 'liked your post'
                                    : notif.type === 'comment'
                                      ? 'commented on your post'
                                      : notif.type === 'live'
                                        ? 'went live'
                                        : 'sent you a message'}
                                </span>
                              </p>
                              {notif.snippet && (
                                <p className="text-xs text-zinc-500 truncate mt-0.5">
                                  “{notif.snippet}”
                                </p>
                              )}
                              <p className="text-xs text-zinc-400 font-mono-nums mt-1">
                                {formatRelativeTime(notif.createdAtMs)}
                              </p>
                            </div>
                          </button>

                          <div className="flex items-center gap-1 shrink-0">
                            {!notif.read && (
                              <span className="w-2.5 h-2.5 rounded-full bg-[#0A0A0C]" />
                            )}
                            <button
                              type="button"
                              onClick={() => void handleDeleteNotification(notif.id)}
                              aria-label="Dismiss notification"
                              className="min-h-[38px] min-w-[38px] rounded-full hover:bg-black/5 text-zinc-400 hover:text-zinc-700 flex items-center justify-center"
                            >
                              <Trash2 className="w-4 h-4" />
                            </button>
                          </div>
                        </div>
                      ))}
                    </div>
                  )}
                </div>
              </div>
            </div>
          </motion.div>
        )}
      </AnimatePresence>

      {/* Post-Signup Gamer Onboarding Questionnaire */}
      <AnimatePresence>
        {onboardingOpen && authUser && profile && (
          <motion.div
            initial={{ opacity: 0, y: 24 }}
            animate={{ opacity: 1, y: 0 }}
            exit={{ opacity: 0, y: 24 }}
            transition={{ duration: 0.2, ease: [0.16, 1, 0.3, 1] }}
            className="fixed inset-0 z-50 bg-white flex flex-col w-full h-dvh overflow-hidden"
          >
            <div className="h-14 px-4 border-b border-black/10 flex items-center justify-between shrink-0">
              <div className="flex items-center gap-2">
                <Gamepad2 className="w-5 h-5 text-[#0A0A0C]" />
                <span className="font-display text-lg font-bold text-[#0A0A0C]">
                  Gamer Setup
                </span>
              </div>
              <button
                type="button"
                disabled={obSaving}
                onClick={() => void handleCompleteOnboarding(true)}
                className="min-h-[38px] px-3.5 rounded-full text-sm font-semibold text-zinc-500 hover:text-[#0A0A0C] hover:bg-black/5 transition-colors"
              >
                Skip
              </button>
            </div>

            <div className="flex-1 overflow-y-auto px-4 sm:px-6 py-6">
              <div className="max-w-xl mx-auto space-y-6 pb-10">
                <div className="space-y-1.5">
                  <div className="inline-flex items-center gap-1.5 text-xs font-bold uppercase tracking-wider text-zinc-500">
                    <Sparkles className="w-3.5 h-3.5" />
                    <span>Welcome, {profile.displayName}</span>
                  </div>
                  <h1 className="font-display text-2xl sm:text-3xl font-extrabold text-[#0A0A0C]">
                    Tell gamers what you play
                  </h1>
                  <p className="text-sm text-zinc-600">
                    Pick your favorite game, experience, and play style so your profile matches who you are.
                  </p>
                </div>

                {/* Q1: Favorite Game */}
                <div className="space-y-2.5">
                  <label className="block text-sm font-bold text-[#0A0A0C]">
                    1. Which game do you love playing most?
                  </label>
                  <div className="flex flex-wrap gap-2">
                    {ONBOARDING_GAMES.map((game) => {
                      const active = obGame === game;
                      return (
                        <button
                          key={game}
                          type="button"
                          onClick={() => setObGame(game)}
                          className={`min-h-[40px] px-4 rounded-full text-sm font-semibold border transition-colors ${
                            active
                              ? 'bg-[#0A0A0C] text-white border-[#0A0A0C]'
                              : 'bg-zinc-50 text-zinc-700 border-black/10 hover:border-black/25'
                          }`}
                        >
                          {game}
                        </button>
                      );
                    })}
                  </div>
                  <input
                    type="text"
                    maxLength={50}
                    value={obGame}
                    onChange={(e) => setObGame(e.target.value)}
                    placeholder="Or type another game..."
                    className="w-full min-h-[46px] rounded-2xl bg-zinc-50 border border-black/10 px-4 text-base text-[#0A0A0C] placeholder:text-zinc-400 focus:outline-none focus:ring-2 focus:ring-[#0A0A0C]"
                  />
                </div>

                {/* Q2: Experience Level */}
                <div className="space-y-2.5">
                  <label className="block text-sm font-bold text-[#0A0A0C]">
                    2. What is your gaming experience level?
                  </label>
                  <div className="grid grid-cols-2 gap-2">
                    {EXPERIENCE_LEVELS.map((lvl) => {
                      const active = obExperience === lvl;
                      return (
                        <button
                          key={lvl}
                          type="button"
                          onClick={() => setObExperience(lvl)}
                          className={`min-h-[46px] px-4 rounded-2xl text-sm font-semibold border transition-colors ${
                            active
                              ? 'bg-[#0A0A0C] text-white border-[#0A0A0C]'
                              : 'bg-zinc-50 text-zinc-700 border-black/10 hover:border-black/25'
                          }`}
                        >
                          {lvl}
                        </button>
                      );
                    })}
                  </div>
                </div>

                {/* Q3: Play Style */}
                <div className="space-y-2.5">
                  <label className="block text-sm font-bold text-[#0A0A0C]">
                    3. What is your main role or play style?
                  </label>
                  <div className="flex flex-wrap gap-2">
                    {PLAY_STYLES.map((style) => {
                      const active = obPlayStyle === style;
                      return (
                        <button
                          key={style}
                          type="button"
                          onClick={() => setObPlayStyle(style)}
                          className={`min-h-[40px] px-4 rounded-full text-sm font-semibold border transition-colors ${
                            active
                              ? 'bg-[#0A0A0C] text-white border-[#0A0A0C]'
                              : 'bg-zinc-50 text-zinc-700 border-black/10 hover:border-black/25'
                          }`}
                        >
                          {style}
                        </button>
                      );
                    })}
                  </div>
                </div>

                {/* Q4: Region & Bio */}
                <div className="grid grid-cols-1 gap-4">
                  <div>
                    <label className="block text-sm font-bold text-[#0A0A0C] mb-1.5">
                      4. Region / Server (optional)
                    </label>
                    <input
                      type="text"
                      maxLength={40}
                      value={obRegion}
                      onChange={(e) => setObRegion(e.target.value)}
                      placeholder="e.g. Tanzania, East Africa, Europe..."
                      className="w-full min-h-[46px] rounded-2xl bg-zinc-50 border border-black/10 px-4 text-base text-[#0A0A0C] placeholder:text-zinc-400 focus:outline-none focus:ring-2 focus:ring-[#0A0A0C]"
                    />
                  </div>

                  <div>
                    <label className="block text-sm font-bold text-[#0A0A0C] mb-1.5">
                      5. Short Bio (optional)
                    </label>
                    <textarea
                      rows={3}
                      maxLength={VALIDATION_LIMITS.BIO_MAX}
                      value={obBio}
                      onChange={(e) => setObBio(e.target.value)}
                      placeholder="Write anything about your gaming journey, squad, or goals..."
                      className="w-full rounded-2xl bg-zinc-50 border border-black/10 p-4 text-base text-[#0A0A0C] placeholder:text-zinc-400 focus:outline-none focus:ring-2 focus:ring-[#0A0A0C]"
                    />
                  </div>
                </div>

                {obError && (
                  <p className="text-sm text-red-600 font-medium bg-red-50 border border-red-200 rounded-xl px-4 py-2.5">
                    {obError}
                  </p>
                )}

                <button
                  type="button"
                  disabled={obSaving}
                  onClick={() => void handleCompleteOnboarding(false)}
                  className="w-full min-h-[52px] rounded-full bg-[#0A0A0C] text-white text-base font-bold hover:bg-zinc-800 disabled:opacity-50 transition-colors"
                >
                  {obSaving ? 'Saving...' : 'Save & Start Playing'}
                </button>
              </div>
            </div>
          </motion.div>
        )}
      </AnimatePresence>

      {/* Google Sign-In Modal */}
      <AnimatePresence>
        {authModalOpen && (
          <motion.div
            initial={{ opacity: 0 }}
            animate={{ opacity: 1 }}
            exit={{ opacity: 0 }}
            className="fixed inset-0 z-50 bg-black/45 backdrop-blur-sm flex items-end sm:items-center justify-center p-0 sm:p-4"
          >
            <motion.div
              initial={{ y: 40, opacity: 0 }}
              animate={{ y: 0, opacity: 1 }}
              exit={{ y: 40, opacity: 0 }}
              className="w-full sm:max-w-sm bg-white/95 backdrop-blur-2xl border border-black/10 rounded-t-3xl sm:rounded-3xl p-6 space-y-5 shadow-2xl"
            >
              <div className="flex items-center justify-between">
                <h2 className="font-display text-xl font-bold text-[#0A0A0C]">
                  Join Kodax
                </h2>
                <button
                  type="button"
                  onClick={() => setAuthModalOpen(false)}
                  aria-label="Close sign in"
                  className="min-h-[44px] min-w-[44px] flex items-center justify-center rounded-full hover:bg-black/5 text-zinc-600"
                >
                  <X className="w-5 h-5" />
                </button>
              </div>

              <p className="text-sm text-zinc-600 leading-relaxed">
                Sign in with your Google account to post clips and thoughts, comment on live streams, chat with squads, and customize your gamer profile.
              </p>

              {authError && (
                <p className="text-xs text-red-600 font-medium">{authError}</p>
              )}

              <button
                type="button"
                disabled={authBusy}
                onClick={handleGoogleSignIn}
                className="w-full min-h-[48px] rounded-full bg-[#0A0A0C] text-white text-sm font-semibold flex items-center justify-center gap-2 hover:bg-zinc-800 disabled:opacity-50 transition-colors"
              >
                <LogIn className="w-4 h-4" />
                <span>{authBusy ? 'Signing in...' : 'Continue with Google'}</span>
              </button>
            </motion.div>
          </motion.div>
        )}
      </AnimatePresence>
    </div>
  );
}

export default function App() {
  return (
    <ErrorBoundary>
      <KodaxApp />
    </ErrorBoundary>
  );
}
