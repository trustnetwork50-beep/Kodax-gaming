/**
 * @license
 * SPDX-License-Identifier: Apache-2.0
 */

import React, { useCallback, useEffect, useRef, useState } from 'react';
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
  Award,
  Bell,
  CheckCheck,
  Eye,
  EyeOff,
  Gamepad2,
  Heart,
  LogIn,
  LogOut,
  Mail,
  MessageCircle,
  Radio,
  RefreshCw,
  Search,
  Shield,
  Trash2,
  UserPlus,
  X,
} from 'lucide-react';
import { AnimatePresence, motion } from 'motion/react';
import { AdminDashboardModal } from './components/AdminDashboardModal';
import { ArenaView } from './components/ArenaView';
import { CommunityView } from './components/CommunityView';
import { ErrorBoundary } from './components/ErrorBoundary';
import { FloatingNav } from './components/FloatingNav';
import { FullScreenSearchModal } from './components/FullScreenSearchModal';
import { HomeFeedView } from './components/HomeFeedView';
import { LiveView } from './components/LiveView';
import { ProfileView } from './components/ProfileView';
import {
  auth,
  consumeGoogleRedirectResult,
  db,
  ensureFreshVerifiedToken,
  handleFirestoreError,
  isAdminEmail,
  OperationType,
  resendVerificationEmail,
  sendPasswordReset,
  signInWithEmail,
  signInWithGoogle,
  signOutUser,
  signUpWithEmail,
} from './firebase';
import {
  GamerDirectoryEntry,
  LiveStream,
  NavTab,
  UserNotification,
  UserProfile,
  VALIDATION_LIMITS,
} from './types';
import { isPrivatePreviewProxyUrl, setRuntimeApiBaseUrl } from './utils/api';
import { clearIntegrationStatusCache } from './utils/cloudinary';
import { formatRelativeTime } from './utils/media';
import {
  cleanupStaleLiveStreamsForActor,
  extractTimestampMs,
  isStreamFreshlyLive,
} from './utils/streams';

const ONBOARDING_GAMES = [
  'Free Fire',
  'PUBG Mobile',
  'DLS 27',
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

const PROFILE_CACHE_PREFIX = 'kodax_profile_cache_v1:';
const LAST_UID_KEY = 'kodax_last_uid_v1';

function readCachedProfile(uid?: string | null): UserProfile | null {
  try {
    const targetUid = uid || window.localStorage.getItem(LAST_UID_KEY);
    if (!targetUid) return null;
    const raw = window.localStorage.getItem(`${PROFILE_CACHE_PREFIX}${targetUid}`);
    if (!raw) return null;
    const parsed = JSON.parse(raw) as UserProfile;
    return parsed && parsed.uid === targetUid ? parsed : null;
  } catch {
    return null;
  }
}

function writeCachedProfile(prof: UserProfile) {
  try {
    window.localStorage.setItem(LAST_UID_KEY, prof.uid);
    window.localStorage.setItem(`${PROFILE_CACHE_PREFIX}${prof.uid}`, JSON.stringify(prof));
  } catch {
    // ignore storage quota errors
  }
}

function clearCachedProfile(uid?: string | null) {
  try {
    const lastUid = uid || window.localStorage.getItem(LAST_UID_KEY);
    window.localStorage.removeItem(LAST_UID_KEY);
    if (lastUid) {
      window.localStorage.removeItem(`${PROFILE_CACHE_PREFIX}${lastUid}`);
    }
  } catch {
    // ignore storage errors
  }
}

function formatAuthError(err: unknown): string {
  const raw = err instanceof Error ? err.message : String(err || 'Authentication failed.');
  if (
    raw.includes('auth/invalid-credential') ||
    raw.includes('auth/wrong-password') ||
    raw.includes('auth/user-not-found')
  ) {
    return 'Incorrect email or password. Please try again.';
  }
  if (raw.includes('auth/email-already-in-use')) {
    return 'An account with this email already exists. Try signing in instead.';
  }
  if (raw.includes('auth/weak-password')) {
    return 'Password should be at least 6 characters long.';
  }
  if (raw.includes('auth/invalid-email')) {
    return 'Please enter a valid email address.';
  }
  if (raw.includes('auth/operation-not-allowed')) {
    return 'Email/Password sign-in must be enabled in Firebase Authentication Console.';
  }
  if (raw.includes('auth/too-many-requests')) {
    return 'Too many attempts. Please wait a moment and try again.';
  }
  if (
    raw.includes('auth/popup-closed-by-user') ||
    raw.includes('auth/cancelled-popup-request')
  ) {
    return 'Sign-in was cancelled.';
  }
  if (raw.includes('auth/popup-blocked')) {
    return 'Sign-in popup was blocked by your browser. Please allow popups and try again.';
  }
  if (raw.includes('auth/unauthorized-domain')) {
    return 'This domain is not authorized for sign-in yet in Firebase Console.';
  }
  if (raw.includes('auth/account-exists-with-different-credential')) {
    return 'An account already exists with this email using another sign-in method.';
  }
  if (raw.includes('auth/user-disabled')) {
    return 'This account has been disabled.';
  }
  if (raw.includes('auth/network-request-failed')) {
    return 'Network error. Check your internet connection and try again.';
  }
  if (raw.includes('auth/requires-recent-login')) {
    return 'Please sign out and sign back in before continuing.';
  }
  if (raw.includes('auth/argument-error') || raw.includes('auth/internal-error')) {
    return 'Google sign-in could not open in this window. Please try again or use Email & Password.';
  }
  return raw.replace(/^Firebase:\s*/i, '').replace(/\s*\(auth\/[^)]+\)\.?/i, '');
}

function KodaxApp() {
  const [activeTab, setActiveTab] = useState<NavTab>('home');
  const [authUser, setAuthUser] = useState<User | null>(() => auth.currentUser);
  const [emailVerified, setEmailVerified] = useState<boolean>(() =>
    Boolean(auth.currentUser?.emailVerified)
  );
  const [authReady, setAuthReady] = useState(false);
  const [profile, setProfile] = useState<UserProfile | null>(() =>
    auth.currentUser ? readCachedProfile(auth.currentUser.uid) : null
  );
  const [profileLoading, setProfileLoading] = useState(false);
  const [needsEmailVerification, setNeedsEmailVerification] = useState(false);
  const [verificationBusy, setVerificationBusy] = useState(false);
  const [verificationNotice, setVerificationNotice] = useState<string | null>(null);

  const [authModalOpen, setAuthModalOpen] = useState(false);
  const [authMode, setAuthMode] = useState<'signin' | 'signup'>('signin');
  const [authEmail, setAuthEmail] = useState('');
  const [authPassword, setAuthPassword] = useState('');
  const [authDisplayName, setAuthDisplayName] = useState('');
  const [showPassword, setShowPassword] = useState(false);
  const [authBusy, setAuthBusy] = useState(false);
  const [authError, setAuthError] = useState<string | null>(null);
  const [authNotice, setAuthNotice] = useState<string | null>(null);

  const [requestedStreamId, setRequestedStreamId] = useState<string | null>(null);
  const [requestedDmUser, setRequestedDmUser] = useState<GamerDirectoryEntry | null>(null);
  const [requestedTournamentId, setRequestedTournamentId] = useState<string | null>(null);
  const [requestedChatId, setRequestedChatId] = useState<string | null>(null);
  const [prefillLive, setPrefillLive] = useState<{
    title: string;
    gameTitle: string;
    tournamentId?: string;
    tournamentTitle?: string;
  } | null>(null);
  const [globalSearchOpen, setGlobalSearchOpen] = useState(false);
  const [adminDashboardOpen, setAdminDashboardOpen] = useState(false);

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

  const syncInFlightRef = useRef<{ uid: string; promise: Promise<void> } | null>(null);

  const syncSignedInUserProfile = useCallback(async (user: User) => {
    if (!user.emailVerified) {
      setNeedsEmailVerification(true);
      setProfile(null);
      setOnboardingOpen(false);
      setProfileLoading(false);
      return;
    }

    if (syncInFlightRef.current && syncInFlightRef.current.uid === user.uid) {
      return syncInFlightRef.current.promise;
    }

    const runSync = async () => {
      setNeedsEmailVerification(false);
      setVerificationNotice(null);

      const cached = readCachedProfile(user.uid);
      if (cached) {
        setProfile((prev) => prev || cached);
      }

      setProfileLoading(true);
      await ensureFreshVerifiedToken(user);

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
            dmPrivacy: data.dmPrivacy === 'mutuals' ? 'mutuals' : 'everyone',
            onboardingCompleted: onboardingDone,
          };
          setProfile(loadedProfile);
          writeCachedProfile(loadedProfile);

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
            dmPrivacy: loadedProfile.dmPrivacy || 'everyone',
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
          const safeName = (
            user.displayName ||
            user.email?.split('@')[0] ||
            'Kodax Player'
          ).slice(0, VALIDATION_LIMITS.DISPLAY_NAME_MAX);
          const safeHandle = makeSafeHandle(user);
          const initialProfile: Record<string, unknown> = {
            uid: user.uid,
            displayName: safeName,
            handle: safeHandle,
            bio: '',
            favoriteGame: '',
            region: '',
            experienceLevel: '',
            playStyle: '',
            dmPrivacy: 'everyone',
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
            dmPrivacy: 'everyone',
            searchable: true,
            updatedAt: serverTimestamp(),
          };
          if (user.photoURL && user.photoURL.length <= VALIDATION_LIMITS.MEDIA_URL_MAX) {
            dirPayload.avatarUrl = user.photoURL;
          }
          await setDoc(doc(db, 'gamerDirectory', user.uid), dirPayload, { merge: true });

          const createdProfile: UserProfile = {
            uid: user.uid,
            displayName: safeName,
            handle: safeHandle,
            bio: '',
            avatarUrl: user.photoURL || undefined,
            favoriteGame: '',
            region: '',
            experienceLevel: '',
            playStyle: '',
            dmPrivacy: 'everyone',
            onboardingCompleted: false,
          };
          setProfile(createdProfile);
          writeCachedProfile(createdProfile);
          setObGame('');
          setObExperience('');
          setObPlayStyle('');
          setObRegion('');
          setObBio('');
          setOnboardingOpen(true);
        }
      } catch (error) {
        const errCode = (error as { code?: string })?.code || '';
        const errMsg = error instanceof Error ? error.message : String(error);
        const isTransientOffline =
          errCode === 'unavailable' || errMsg.includes('client is offline');
        if (isTransientOffline && cached) {
          setProfile(cached);
        } else {
          handleFirestoreError(error, OperationType.GET, `users/${user.uid}`);
        }
      } finally {
        setProfileLoading(false);
        if (syncInFlightRef.current?.uid === user.uid) {
          syncInFlightRef.current = null;
        }
      }
    };

    const promise = runSync();
    syncInFlightRef.current = { uid: user.uid, promise };
    return promise;
  }, []);

  useEffect(() => {
    let active = true;
    let unsubscribe: (() => void) | undefined;

    const bootstrapAuth = async () => {
      try {
        await auth.authStateReady();
        await consumeGoogleRedirectResult().catch((err) => {
          if (active) {
            setAuthError(formatAuthError(err));
          }
        });
      } catch {
        // ignore persistence hydration failure
      }
      if (!active) return;

      const handleAuthChange = async (user: User | null) => {
        if (!active) return;
        const resolvedUser = auth.currentUser ?? user;
        setAuthUser(resolvedUser);
        setEmailVerified(Boolean(resolvedUser?.emailVerified));

        if (!resolvedUser) {
          clearCachedProfile();
          setProfile(null);
          setNeedsEmailVerification(false);
          setOnboardingOpen(false);
          setAdminDashboardOpen(false);
          setGlobalSearchOpen(false);
          setNotificationsOpen(false);
          setNotifications([]);
          setRequestedStreamId(null);
          setRequestedDmUser(null);
          setRequestedTournamentId(null);
          setRequestedChatId(null);
          setPrefillLive(null);
          setProfileLoading(false);
          setAuthReady(true);
          return;
        }

        if (resolvedUser.emailVerified) {
          const cached = readCachedProfile(resolvedUser.uid);
          if (cached) {
            setProfile(cached);
            setAuthReady(true);
          }
        }

        await syncSignedInUserProfile(resolvedUser);
        if (active) {
          setAuthReady(true);
        }
      };

      // Resolve current persisted user immediately before subscribing so UI never flashes signed-out
      await handleAuthChange(auth.currentUser);
      if (!active) return;

      unsubscribe = onAuthStateChanged(auth, (user) => {
        void handleAuthChange(user);
      });
    };

    void bootstrapAuth();

    return () => {
      active = false;
      unsubscribe?.();
    };
  }, [syncSignedInUserProfile]);

  // Sync admin-configured public backend URL for standalone Android APKs
  useEffect(() => {
    const unsub = onSnapshot(
      doc(db, 'appConfig', 'runtime'),
      (snap) => {
        const rawUrl = snap.exists() ? String(snap.data().apiBaseUrl || '') : '';
        setRuntimeApiBaseUrl(rawUrl && !isPrivatePreviewProxyUrl(rawUrl) ? rawUrl : '');
        clearIntegrationStatusCache();
      },
      () => {
        // Ignore optional runtime config read failure when offline
      }
    );
    return unsub;
  }, []);

  // Subscribe to personal activity notifications
  useEffect(() => {
    if (!authUser || !emailVerified) {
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
  }, [authUser, emailVerified]);

  const [liveNowTick, setLiveNowTick] = useState(() => Date.now());
  const cleanedStreamsKeyRef = useRef<string>('');

  useEffect(() => {
    const timer = window.setInterval(() => {
      setLiveNowTick(Date.now());
    }, 20_000);
    return () => window.clearInterval(timer);
  }, []);

  // Automatically purge ended or stale live streams & ensure public APK backend URL is synced
  useEffect(() => {
    if (!authUser || !emailVerified) return;
    const adminFlag = isAdminEmail(authUser.email);
    const key = `${authUser.uid}:${adminFlag ? 'admin' : 'user'}`;
    if (cleanedStreamsKeyRef.current === key) return;
    cleanedStreamsKeyRef.current = key;
    void cleanupStaleLiveStreamsForActor({ uid: authUser.uid, isAdmin: adminFlag });

    if (adminFlag && authUser.email) {
      const runtimeRef = doc(db, 'appConfig', 'runtime');
      void getDoc(runtimeRef)
        .then((snap) => {
          const existing = snap.exists() ? String(snap.data().apiBaseUrl || '').trim() : '';
          if (!existing || isPrivatePreviewProxyUrl(existing)) {
            return setDoc(runtimeRef, {
              apiBaseUrl: 'https://kodaxapp.ai.studio',
              updatedByEmail: authUser.email,
              updatedAt: serverTimestamp(),
            });
          }
          return undefined;
        })
        .catch(() => {});
    }
  }, [authUser, emailVerified]);

  // Subscribe to active public live streams for live notifications
  useEffect(() => {
    const q = query(
      collection(db, 'streams'),
      where('visibility', '==', 'public'),
      orderBy('startedAt', 'desc'),
      limit(20)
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
          .filter(
            (s) => isStreamFreshlyLive(s, nowMs) && (!authUser || s.hostId !== authUser.uid)
          );
        setLiveAlerts(active);
      },
      () => {}
    );
    return unsub;
  }, [authUser]);

  const handleGoogleSignIn = async () => {
    setAuthError(null);
    setAuthNotice(null);
    setAuthBusy(true);
    try {
      const cred = await signInWithGoogle();
      if (cred) {
        setAuthModalOpen(false);
      }
    } catch (err) {
      setAuthError(formatAuthError(err));
    } finally {
      setAuthBusy(false);
    }
  };

  const handleEmailAuthSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    setAuthError(null);
    setAuthNotice(null);

    const email = authEmail.trim();
    if (!email || !authPassword) {
      setAuthError('Enter both your email and password.');
      return;
    }
    if (authMode === 'signup' && authPassword.length < 6) {
      setAuthError('Password must be at least 6 characters.');
      return;
    }

    setAuthBusy(true);
    try {
      if (authMode === 'signin') {
        const cred = await signInWithEmail(email, authPassword);
        setAuthModalOpen(false);
        if (!cred.user.emailVerified) {
          setNeedsEmailVerification(true);
        } else {
          await ensureFreshVerifiedToken(cred.user);
        }
      } else {
        const res = await signUpWithEmail(email, authPassword, authDisplayName);
        setAuthModalOpen(false);
        setNeedsEmailVerification(true);
        setVerificationNotice(
          res.verificationSent
            ? `We sent a verification link to ${email}. Click the link in your inbox, then tap "I've Verified — Continue".`
            : `Account created! Tap "Resend Email" below if the verification link for ${email} did not arrive.`
        );
      }
      setAuthPassword('');
    } catch (err) {
      setAuthError(formatAuthError(err));
    } finally {
      setAuthBusy(false);
    }
  };

  const handleForgotPassword = async () => {
    setAuthError(null);
    setAuthNotice(null);
    const email = authEmail.trim();
    if (!email) {
      setAuthError('Enter your email address above first so we can send a reset link.');
      return;
    }
    setAuthBusy(true);
    try {
      await sendPasswordReset(email);
      setAuthNotice(`Password reset link sent to ${email}. Check your inbox or spam folder.`);
    } catch (err) {
      setAuthError(formatAuthError(err));
    } finally {
      setAuthBusy(false);
    }
  };

  const handleCheckVerification = async () => {
    if (!auth.currentUser) return;
    setVerificationBusy(true);
    setVerificationNotice(null);
    try {
      await auth.currentUser.reload();
      const refreshed = auth.currentUser;
      setAuthUser(refreshed);
      setEmailVerified(Boolean(refreshed.emailVerified));
      if (refreshed.emailVerified) {
        await refreshed.getIdToken(true);
        await syncSignedInUserProfile(refreshed);
      } else {
        setVerificationNotice(
          'Your email is still unverified. Open the link we sent to your inbox, then try again.'
        );
      }
    } catch (err) {
      setVerificationNotice(formatAuthError(err));
    } finally {
      setVerificationBusy(false);
    }
  };

  const handleResendVerification = async () => {
    setVerificationBusy(true);
    setVerificationNotice(null);
    try {
      await resendVerificationEmail();
      setVerificationNotice('Verification email resent. Check your inbox or spam folder.');
    } catch (err) {
      setVerificationNotice(formatAuthError(err));
    } finally {
      setVerificationBusy(false);
    }
  };

  const handleSignOutUnverified = async () => {
    setVerificationBusy(true);
    try {
      clearCachedProfile(authUser?.uid);
      await signOutUser();
      setNeedsEmailVerification(false);
      setVerificationNotice(null);
    } finally {
      setVerificationBusy(false);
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

      const updatedProfile: UserProfile = {
        ...profile,
        favoriteGame: cleanGame,
        experienceLevel: cleanExp,
        playStyle: cleanStyle,
        region: cleanRegion,
        bio: cleanBio,
        onboardingCompleted: true,
      };
      setProfile(updatedProfile);
      writeCachedProfile(updatedProfile);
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
    } else if (notif.type === 'follow') {
      setActiveTab('profile');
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

  const freshLiveAlerts = liveAlerts.filter((s) => isStreamFreshlyLive(s, liveNowTick));
  const unreadCount = notifications.filter((n) => !n.read).length;
  const totalAlertBadge = unreadCount > 0 ? unreadCount : freshLiveAlerts.length;
  const isLiveFullscreen = activeTab === 'live';
  const verifiedUid = authUser && emailVerified ? authUser.uid : null;
  const isAdmin = Boolean(verifiedUid && isAdminEmail(authUser?.email));

  if (!authReady) {
    return (
      <div className="min-h-dvh kodax-canvas-bg text-[#0A0A0C] flex flex-col items-center justify-center p-6">
        <div className="flex flex-col items-center gap-3">
          <img
            src="/assets/aistudio/1797411860276_aa977d2d.jpg"
            alt="Kodax"
            className="w-16 h-16 rounded-2xl object-cover shadow-lg"
          />
          <p className="font-display text-xl font-extrabold tracking-tight text-[#0A0A0C]">
            Kodax
          </p>
        </div>
      </div>
    );
  }

  return (
    <div
      className={`min-h-dvh w-full max-w-full overflow-x-clip transition-colors duration-200 ${
        isLiveFullscreen
          ? 'bg-[#0A0A0C]'
          : 'kodax-canvas-bg text-[#0A0A0C]'
      }`}
    >
      {/* Compact Sticky Top Bar (omitted on full-screen Live view) */}
      {!isLiveFullscreen && (
        <header className="sticky top-0 z-30 w-full border-x-0 border-t-0 rounded-none glass-surface pt-[env(safe-area-inset-top)] transition-colors duration-200">
          <div className="max-w-5xl mx-auto px-3 sm:px-4 h-14 flex items-center justify-between gap-2 sm:gap-4">
            {/* Brand Wordmark */}
            <button
              type="button"
              onClick={() => setActiveTab('home')}
              className="flex items-center gap-2 font-display text-2xl font-extrabold tracking-tight whitespace-nowrap shrink-0 text-[#0A0A0C]"
            >
              <img
                src="/assets/aistudio/1797411860276_aa977d2d.jpg"
                alt="Kodax logo"
                className="w-8 h-8 rounded-lg object-cover shadow-sm"
              />
              <span>Kodax</span>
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

            {/* Global Search, Admin Console, Notifications Bell + Profile / Sign In */}
            <div className="flex items-center gap-1.5 sm:gap-2 shrink-0">
              <button
                type="button"
                onClick={() => setGlobalSearchOpen(true)}
                aria-label="Global Search"
                className="min-h-[42px] min-w-[42px] rounded-full hover:bg-black/5 text-[#0A0A0C] flex items-center justify-center transition-colors"
              >
                <Search className="w-5 h-5" />
              </button>

              {isAdmin && (
                <button
                  type="button"
                  onClick={() => setAdminDashboardOpen(true)}
                  aria-label="Admin Console"
                  title="Admin Console"
                  className="min-h-[40px] px-3 rounded-full bg-[#0A0A0C] text-white text-xs font-bold flex items-center gap-1.5 hover:bg-zinc-800 transition-colors"
                >
                  <Shield className="w-3.5 h-3.5" />
                  <span className="hidden sm:inline">Admin</span>
                </button>
              )}

              <button
                type="button"
                onClick={() => setNotificationsOpen(true)}
                aria-label="Notifications"
                className="relative min-h-[42px] min-w-[42px] rounded-full hover:bg-black/5 text-[#0A0A0C] flex items-center justify-center transition-colors"
              >
                <Bell className="w-5 h-5" />
                {(unreadCount > 0 || freshLiveAlerts.length > 0) && (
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

              {!authReady || (verifiedUid && !profile && profileLoading) ? (
                <div className="w-24 h-10 rounded-full animate-pulse bg-zinc-200/80" />
              ) : authUser && needsEmailVerification ? (
                <button
                  type="button"
                  onClick={() => void handleCheckVerification()}
                  className="min-h-[40px] px-4 py-1.5 rounded-full text-sm font-semibold transition-colors whitespace-nowrap bg-amber-500 text-white hover:bg-amber-600"
                >
                  Verify Email
                </button>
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
                  onClick={() => {
                    setAuthError(null);
                    setAuthNotice(null);
                    setAuthModalOpen(true);
                  }}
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
      <main className="w-full max-w-full overflow-x-clip">
        {activeTab === 'home' && (
          <HomeFeedView
            currentUserId={verifiedUid}
            profile={profile}
            onRequireAuth={() => {
              if (authUser && !emailVerified) {
                setNeedsEmailVerification(true);
              } else {
                setAuthModalOpen(true);
              }
            }}
            onNavigateLive={(streamId) => {
              if (streamId) setRequestedStreamId(streamId);
              setActiveTab('live');
            }}
            onStartDirectChat={(gamer) => {
              setRequestedDmUser(gamer);
              setActiveTab('community');
            }}
            onOpenGlobalSearch={() => setGlobalSearchOpen(true)}
          />
        )}
        {activeTab === 'arena' && (
          <ArenaView
            currentUserId={verifiedUid}
            profile={profile}
            isAdmin={isAdmin}
            onRequireAuth={() => {
              if (authUser && !emailVerified) {
                setNeedsEmailVerification(true);
              } else {
                setAuthModalOpen(true);
              }
            }}
            onStartDirectChat={(gamer) => {
              setRequestedDmUser(gamer);
              setActiveTab('community');
            }}
            onGoLiveForMatch={(payload) => {
              setPrefillLive(payload);
              setActiveTab('live');
            }}
            requestedTournamentId={requestedTournamentId}
            onClearRequestedTournamentId={() => setRequestedTournamentId(null)}
          />
        )}
        {activeTab === 'live' && (
          <LiveView
            currentUserId={verifiedUid}
            profile={profile}
            onRequireAuth={() => {
              if (authUser && !emailVerified) {
                setNeedsEmailVerification(true);
              } else {
                setAuthModalOpen(true);
              }
            }}
            onExitLive={() => setActiveTab('home')}
            onStartDirectChat={(gamer) => {
              setRequestedDmUser(gamer);
              setActiveTab('community');
            }}
            requestedStreamId={requestedStreamId}
            prefillLive={prefillLive}
            onClearPrefillLive={() => setPrefillLive(null)}
          />
        )}
        {activeTab === 'community' && (
          <CommunityView
            currentUserId={verifiedUid}
            profile={profile}
            onRequireAuth={() => {
              if (authUser && !emailVerified) {
                setNeedsEmailVerification(true);
              } else {
                setAuthModalOpen(true);
              }
            }}
            onWatchStream={(streamId) => {
              setRequestedStreamId(streamId);
              setActiveTab('live');
            }}
            requestedDmUser={requestedDmUser}
            onClearRequestedDmUser={() => setRequestedDmUser(null)}
            requestedChatId={requestedChatId}
            onClearRequestedChatId={() => setRequestedChatId(null)}
          />
        )}
        {activeTab === 'profile' && (
          !authReady || (verifiedUid && !profile && profileLoading) ? (
            <div className="max-w-3xl mx-auto px-4 pt-6 pb-28">
              <div className="bg-white/85 rounded-3xl overflow-hidden border border-black/10 p-8 space-y-4 animate-pulse">
                <div className="w-24 h-24 rounded-full bg-zinc-200 mx-auto border-4 border-white" />
                <div className="h-6 w-40 bg-zinc-200 rounded-full mx-auto" />
                <div className="h-4 w-56 bg-zinc-100 rounded-full mx-auto" />
              </div>
            </div>
          ) : (
            <ProfileView
              currentUserId={verifiedUid}
              profile={profile}
              onRequireAuth={() => {
                if (authUser && !emailVerified) {
                  setNeedsEmailVerification(true);
                } else {
                  setAuthModalOpen(true);
                }
              }}
              onProfileUpdated={(updated) => {
                setProfile(updated);
                writeCachedProfile(updated);
              }}
              onStartDirectChat={(gamer) => {
                setRequestedDmUser(gamer);
                setActiveTab('community');
              }}
            />
          )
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
            className="fixed inset-0 z-50 bg-white flex flex-col w-full h-dvh overflow-hidden pt-[env(safe-area-inset-top)] pb-[env(safe-area-inset-bottom)]"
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

              {verifiedUid && unreadCount > 0 && (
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
                {freshLiveAlerts.length > 0 && (
                  <div className="space-y-2.5">
                    <p className="text-xs font-bold uppercase tracking-wider text-zinc-500">
                      Live Now
                    </p>
                    <div className="space-y-2">
                      {freshLiveAlerts.map((stream) => (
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

                  {!verifiedUid ? (
                    <div className="rounded-3xl bg-zinc-50 border border-black/10 p-8 text-center space-y-3">
                      <Bell className="w-8 h-8 mx-auto text-zinc-400" />
                      <p className="font-display text-base font-bold text-[#0A0A0C]">
                        Sign in for personal alerts
                      </p>
                      <p className="text-sm text-zinc-500">
                        Get notified when gamers follow you, like, or reply to your posts.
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
                        New followers, likes, and comments will show up here in real time.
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
                                ) : notif.type === 'comment' || notif.type === 'message' ? (
                                  <MessageCircle className="w-3 h-3 text-[#0A0A0C]" />
                                ) : notif.type === 'follow' ? (
                                  <UserPlus className="w-3 h-3 text-[#0A0A0C]" />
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
                                      : notif.type === 'follow'
                                        ? 'started following you'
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
            className="fixed inset-0 z-50 bg-white flex flex-col w-full h-dvh overflow-hidden pt-[env(safe-area-inset-top)] pb-[env(safe-area-inset-bottom)]"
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
                    <Award className="w-3.5 h-3.5" />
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

      {/* Email Verification Gate Modal */}
      <AnimatePresence>
        {authUser && needsEmailVerification && (
          <motion.div
            initial={{ opacity: 0 }}
            animate={{ opacity: 1 }}
            exit={{ opacity: 0 }}
            className="fixed inset-0 z-50 bg-black/50 backdrop-blur-sm flex items-end sm:items-center justify-center p-0 sm:p-4"
          >
            <motion.div
              initial={{ y: 36, opacity: 0 }}
              animate={{ y: 0, opacity: 1 }}
              exit={{ y: 36, opacity: 0 }}
              className="w-full sm:max-w-md bg-white border border-black/10 rounded-t-3xl sm:rounded-3xl p-6 space-y-4 shadow-2xl"
            >
              <div className="w-12 h-12 rounded-2xl bg-[#0A0A0C] text-white flex items-center justify-center">
                <Mail className="w-6 h-6" />
              </div>
              <div className="space-y-1.5">
                <h2 className="font-display text-xl font-bold text-[#0A0A0C]">
                  Verify your email
                </h2>
                <p className="text-sm text-zinc-600 leading-relaxed">
                  We sent a verification link to <span className="font-semibold text-[#0A0A0C]">{authUser.email}</span>. Open your email and tap the verification link before continuing.
                </p>
              </div>

              {verificationNotice && (
                <p className="text-xs font-medium text-zinc-700 bg-zinc-100 border border-black/10 rounded-xl px-3.5 py-2.5">
                  {verificationNotice}
                </p>
              )}

              <div className="space-y-2.5 pt-1">
                <button
                  type="button"
                  disabled={verificationBusy}
                  onClick={() => void handleCheckVerification()}
                  className="w-full min-h-[48px] rounded-full bg-[#0A0A0C] text-white text-sm font-bold flex items-center justify-center gap-2 hover:bg-zinc-800 disabled:opacity-50"
                >
                  <RefreshCw className={`w-4 h-4 ${verificationBusy ? 'animate-spin' : ''}`} />
                  <span>{verificationBusy ? 'Checking...' : "I've Verified — Continue"}</span>
                </button>

                <button
                  type="button"
                  disabled={verificationBusy}
                  onClick={() => void handleResendVerification()}
                  className="w-full min-h-[44px] rounded-full bg-zinc-100 hover:bg-zinc-200 text-[#0A0A0C] text-sm font-semibold disabled:opacity-50"
                >
                  Resend Verification Email
                </button>

                <button
                  type="button"
                  disabled={verificationBusy}
                  onClick={() => void handleSignOutUnverified()}
                  className="w-full min-h-[42px] rounded-full text-zinc-500 hover:text-[#0A0A0C] text-xs font-semibold flex items-center justify-center gap-1.5"
                >
                  <LogOut className="w-3.5 h-3.5" />
                  <span>Use a different account</span>
                </button>
              </div>
            </motion.div>
          </motion.div>
        )}
      </AnimatePresence>

      {/* Sign-In & Create Account Modal (Email/Password + Google) */}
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
              className="w-full sm:max-w-md bg-white/95 backdrop-blur-2xl border border-black/10 rounded-t-3xl sm:rounded-3xl p-6 space-y-4 shadow-2xl max-h-[92dvh] overflow-y-auto"
            >
              <div className="flex items-center justify-between">
                <div className="flex items-center gap-2.5">
                  <img
                    src="/assets/aistudio/1797411860276_aa977d2d.jpg"
                    alt="Kodax"
                    className="w-8 h-8 rounded-lg object-cover shadow-sm"
                  />
                  <h2 className="font-display text-xl font-bold text-[#0A0A0C]">
                    {authMode === 'signin' ? 'Sign in to Kodax' : 'Create Kodax Account'}
                  </h2>
                </div>
                <button
                  type="button"
                  onClick={() => setAuthModalOpen(false)}
                  aria-label="Close sign in"
                  className="min-h-[44px] min-w-[44px] flex items-center justify-center rounded-full hover:bg-black/5 text-zinc-600"
                >
                  <X className="w-5 h-5" />
                </button>
              </div>

              {/* Mode Switcher */}
              <div className="grid grid-cols-2 p-1 rounded-full bg-zinc-100">
                <button
                  type="button"
                  onClick={() => {
                    setAuthMode('signin');
                    setAuthError(null);
                    setAuthNotice(null);
                  }}
                  className={`min-h-[40px] rounded-full text-sm font-semibold transition-colors ${
                    authMode === 'signin'
                      ? 'bg-[#0A0A0C] text-white'
                      : 'text-zinc-600 hover:text-[#0A0A0C]'
                  }`}
                >
                  Sign In
                </button>
                <button
                  type="button"
                  onClick={() => {
                    setAuthMode('signup');
                    setAuthError(null);
                    setAuthNotice(null);
                  }}
                  className={`min-h-[40px] rounded-full text-sm font-semibold transition-colors ${
                    authMode === 'signup'
                      ? 'bg-[#0A0A0C] text-white'
                      : 'text-zinc-600 hover:text-[#0A0A0C]'
                  }`}
                >
                  Create Account
                </button>
              </div>

              <form onSubmit={(e) => void handleEmailAuthSubmit(e)} className="space-y-3">
                {authMode === 'signup' && (
                  <div>
                    <label className="block text-xs font-bold text-zinc-600 mb-1">
                      Gamer Name
                    </label>
                    <input
                      type="text"
                      maxLength={VALIDATION_LIMITS.DISPLAY_NAME_MAX}
                      value={authDisplayName}
                      onChange={(e) => setAuthDisplayName(e.target.value)}
                      placeholder="e.g. Ace Striker"
                      className="w-full min-h-[46px] rounded-2xl bg-zinc-50 border border-black/10 px-4 text-sm text-[#0A0A0C] placeholder:text-zinc-400 focus:outline-none focus:ring-2 focus:ring-[#0A0A0C]"
                    />
                  </div>
                )}

                <div>
                  <label className="block text-xs font-bold text-zinc-600 mb-1">
                    Email
                  </label>
                  <input
                    type="email"
                    autoComplete="email"
                    required
                    value={authEmail}
                    onChange={(e) => setAuthEmail(e.target.value)}
                    placeholder="player@example.com"
                    className="w-full min-h-[46px] rounded-2xl bg-zinc-50 border border-black/10 px-4 text-sm text-[#0A0A0C] placeholder:text-zinc-400 focus:outline-none focus:ring-2 focus:ring-[#0A0A0C]"
                  />
                </div>

                <div>
                  <div className="flex items-center justify-between mb-1">
                    <label className="text-xs font-bold text-zinc-600">
                      Password
                    </label>
                    {authMode === 'signin' && (
                      <button
                        type="button"
                        disabled={authBusy}
                        onClick={() => void handleForgotPassword()}
                        className="text-xs font-semibold text-zinc-500 hover:text-[#0A0A0C]"
                      >
                        Forgot password?
                      </button>
                    )}
                  </div>
                  <div className="relative">
                    <input
                      type={showPassword ? 'text' : 'password'}
                      autoComplete={authMode === 'signin' ? 'current-password' : 'new-password'}
                      required
                      minLength={6}
                      value={authPassword}
                      onChange={(e) => setAuthPassword(e.target.value)}
                      placeholder={authMode === 'signup' ? 'At least 6 characters' : 'Enter password'}
                      className="w-full min-h-[46px] rounded-2xl bg-zinc-50 border border-black/10 pl-4 pr-12 text-sm text-[#0A0A0C] placeholder:text-zinc-400 focus:outline-none focus:ring-2 focus:ring-[#0A0A0C]"
                    />
                    <button
                      type="button"
                      onClick={() => setShowPassword((v) => !v)}
                      aria-label={showPassword ? 'Hide password' : 'Show password'}
                      className="absolute right-1 top-1/2 -translate-y-1/2 w-10 h-10 rounded-full flex items-center justify-center text-zinc-500 hover:text-[#0A0A0C]"
                    >
                      {showPassword ? <EyeOff className="w-4 h-4" /> : <Eye className="w-4 h-4" />}
                    </button>
                  </div>
                </div>

                {authError && (
                  <p className="text-xs text-red-600 font-medium bg-red-50 border border-red-200 rounded-xl px-3.5 py-2">
                    {authError}
                  </p>
                )}

                {authNotice && (
                  <p className="text-xs text-emerald-700 font-medium bg-emerald-50 border border-emerald-200 rounded-xl px-3.5 py-2">
                    {authNotice}
                  </p>
                )}

                <button
                  type="submit"
                  disabled={authBusy}
                  className="w-full min-h-[48px] rounded-full bg-[#0A0A0C] text-white text-sm font-bold flex items-center justify-center gap-2 hover:bg-zinc-800 disabled:opacity-50 transition-colors"
                >
                  <Mail className="w-4 h-4" />
                  <span>
                    {authBusy
                      ? 'Please wait...'
                      : authMode === 'signin'
                        ? 'Sign In with Email'
                        : 'Create Account'}
                  </span>
                </button>
              </form>

              <div className="flex items-center gap-3">
                <div className="h-px flex-1 bg-black/10" />
                <span className="text-xs font-medium text-zinc-400">or</span>
                <div className="h-px flex-1 bg-black/10" />
              </div>

              <button
                type="button"
                disabled={authBusy}
                onClick={handleGoogleSignIn}
                className="w-full min-h-[48px] rounded-full bg-zinc-100 hover:bg-zinc-200 text-[#0A0A0C] text-sm font-semibold flex items-center justify-center gap-2 disabled:opacity-50 transition-colors"
              >
                <LogIn className="w-4 h-4" />
                <span>Continue with Google</span>
              </button>
            </motion.div>
          </motion.div>
        )}
      </AnimatePresence>
      {/* Full-Screen Global Search */}
      <FullScreenSearchModal
        open={globalSearchOpen}
        currentUserId={verifiedUid}
        profile={profile}
        onClose={() => setGlobalSearchOpen(false)}
        onRequireAuth={() => {
          if (authUser && !emailVerified) {
            setNeedsEmailVerification(true);
          } else {
            setAuthModalOpen(true);
          }
        }}
        onStartDirectChat={(gamer) => {
          setRequestedDmUser(gamer);
          setActiveTab('community');
        }}
        onOpenTournament={(tid) => {
          setRequestedTournamentId(tid);
          setActiveTab('arena');
        }}
        onWatchStream={(sid) => {
          setRequestedStreamId(sid);
          setActiveTab('live');
        }}
        onOpenGroup={(cid) => {
          setRequestedChatId(cid);
          setActiveTab('community');
        }}
        onOpenHomeFeed={() => setActiveTab('home')}
      />

      {/* Verified Admin Full Oversight Console */}
      <AdminDashboardModal
        open={adminDashboardOpen}
        isAdmin={isAdmin}
        onClose={() => setAdminDashboardOpen(false)}
        onOpenTournament={(tid) => {
          setRequestedTournamentId(tid);
          setActiveTab('arena');
        }}
        onWatchStream={(sid) => {
          setRequestedStreamId(sid);
          setActiveTab('live');
        }}
        onStartDirectChat={(gamer) => {
          setRequestedDmUser(gamer);
          setActiveTab('community');
        }}
      />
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
