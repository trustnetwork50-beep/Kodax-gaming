import {
  collection,
  doc,
  getDoc,
  getDocs,
  limit,
  query,
  serverTimestamp,
  where,
  writeBatch,
} from 'firebase/firestore';
import { db } from '../firebase';
import { FeedPost, LiveStream } from '../types';

export const GENERATED_ASSETS = {
  feedEsportsArena: '/src/assets/images/feed_esports_arena_1797151135402.jpg',
  feedControllerMacro: '/src/assets/images/feed_controller_macro_1797151135608.jpg',
  liveStreamStage: '/src/assets/images/live_stream_stage_1797151138571.jpg',
  liveStreamTournament: '/src/assets/images/live_stream_tournament_1797151135588.jpg',
  communityBanner: '/src/assets/images/community_banner_tactical_1797151136529.jpg',
  profileCover: '/src/assets/images/profile_cover_minimal_1797151136339.jpg',
} as const;

export const STARTER_POSTS: FeedPost[] = [
  {
    id: 'starter-post-setup',
    authorId: 'kodax-curated',
    authorName: 'Kaelen Vance',
    authorHandle: 'kaelen.fps',
    type: 'image',
    content:
      'Dialed in the 240Hz OLED desk angle and switched to a linear 45g switch profile before tonight’s qualifiers. Zero clutter, zero glare.',
    mediaUrl: GENERATED_ASSETS.feedEsportsArena,
    gameTag: 'Valorant',
    visibility: 'public',
    likeCount: 184,
    commentCount: 2,
    createdAtMs: Date.now() - 1000 * 60 * 24,
    isStarter: true,
  },
  {
    id: 'starter-post-pad',
    authorId: 'kodax-curated',
    authorName: 'Nadia Okafor',
    authorHandle: 'nadia_clutch',
    type: 'image',
    content:
      'Matte rear paddles broke in smoothly after 40 hours of ranked scrims. Drop your deadzone curves below.',
    mediaUrl: GENERATED_ASSETS.feedControllerMacro,
    gameTag: 'Apex Legends',
    visibility: 'public',
    likeCount: 92,
    commentCount: 1,
    createdAtMs: Date.now() - 1000 * 60 * 95,
    isStarter: true,
  },
  {
    id: 'starter-post-thought',
    authorId: 'kodax-curated',
    authorName: 'Sora Takahashi',
    authorHandle: 'sora.gg',
    type: 'thought',
    content:
      'Unpopular opinion: 120Hz frame pacing consistency beats peak 240Hz frame spikes every single round in late-circle endgames.',
    gameTag: 'Counter-Strike 2',
    visibility: 'public',
    likeCount: 311,
    commentCount: 0,
    createdAtMs: Date.now() - 1000 * 60 * 180,
    isStarter: true,
  },
];

export const STARTER_STREAMS: LiveStream[] = [
  {
    id: 'starter-stream-stage',
    hostId: 'kodax-curated',
    hostName: 'Arena Main Feed',
    hostHandle: 'kodax.live',
    hostAvatar: GENERATED_ASSETS.feedEsportsArena,
    title: 'Split Finals — Map 2 Tactical POV & Comms',
    gameTitle: 'Valorant',
    videoMode: 'tactical',
    allowComments: true,
    posterUrl: GENERATED_ASSETS.liveStreamStage,
    visibility: 'public',
    isLive: true,
    viewerCount: 14280,
    startedAtMs: Date.now() - 1000 * 60 * 42,
    isStarter: true,
  },
  {
    id: 'starter-stream-lan',
    hostId: 'kodax-curated',
    hostName: 'AET vs NOVA Broadcast',
    hostHandle: 'lan.circuit',
    hostAvatar: GENERATED_ASSETS.feedControllerMacro,
    title: 'Grand Stage LAN Quarterfinals — Open Mic',
    gameTitle: 'Apex Legends',
    videoMode: 'tournament',
    allowComments: true,
    posterUrl: GENERATED_ASSETS.liveStreamTournament,
    visibility: 'public',
    isLive: true,
    viewerCount: 8640,
    startedAtMs: Date.now() - 1000 * 60 * 18,
    isStarter: true,
  },
];

export async function ensureStarterContentOnFirstSignIn(
  uid: string,
  displayName: string,
  handle: string
) {
  try {
    const existingPosts = await getDocs(
      query(collection(db, 'posts'), where('visibility', '==', 'public'), limit(1))
    );
    if (!existingPosts.empty) return;

    const postRef1 = doc(db, 'posts', 'starter-post-setup');
    const postRef2 = doc(db, 'posts', 'starter-post-pad');
    const streamRef1 = doc(db, 'streams', 'starter-stream-stage');
    const streamRef2 = doc(db, 'streams', 'starter-stream-lan');

    const [p1Snap, p2Snap, s1Snap, s2Snap] = await Promise.all([
      getDoc(postRef1),
      getDoc(postRef2),
      getDoc(streamRef1),
      getDoc(streamRef2),
    ]);

    const batch = writeBatch(db);
    let writeCount = 0;

    const safeName = (displayName || 'Kodax Player').slice(0, 60);
    const safeHandle = (handle || 'player').length >= 2 ? handle.slice(0, 40) : 'kodax_player';

    if (!p1Snap.exists()) {
      batch.set(postRef1, {
        authorId: uid,
        authorName: safeName,
        authorHandle: safeHandle,
        type: 'image',
        content:
          'Dialed in the 240Hz OLED desk angle and switched to a linear 45g switch profile before tonight’s qualifiers. Zero clutter, zero glare.',
        mediaUrl: GENERATED_ASSETS.feedEsportsArena,
        gameTag: 'Valorant',
        visibility: 'public',
        likeCount: 0,
        commentCount: 0,
        createdAt: serverTimestamp(),
        updatedAt: serverTimestamp(),
      });
      writeCount += 1;
    }

    if (!p2Snap.exists()) {
      batch.set(postRef2, {
        authorId: uid,
        authorName: safeName,
        authorHandle: safeHandle,
        type: 'image',
        content:
          'Matte rear paddles broke in smoothly after 40 hours of ranked scrims. Drop your deadzone curves below.',
        mediaUrl: GENERATED_ASSETS.feedControllerMacro,
        gameTag: 'Apex Legends',
        visibility: 'public',
        likeCount: 0,
        commentCount: 0,
        createdAt: serverTimestamp(),
        updatedAt: serverTimestamp(),
      });
      writeCount += 1;
    }

    if (!s1Snap.exists()) {
      batch.set(streamRef1, {
        hostId: uid,
        hostName: 'Arena Main Feed',
        hostHandle: 'kodax.live',
        title: 'Split Finals — Map 2 Tactical POV & Comms',
        gameTitle: 'Valorant',
        videoMode: 'tactical',
        posterUrl: GENERATED_ASSETS.liveStreamStage,
        visibility: 'public',
        isLive: true,
        viewerCount: 1,
        startedAt: serverTimestamp(),
        updatedAt: serverTimestamp(),
      });
      writeCount += 1;
    }

    if (!s2Snap.exists()) {
      batch.set(streamRef2, {
        hostId: uid,
        hostName: 'AET vs NOVA Broadcast',
        hostHandle: 'lan.circuit',
        title: 'Grand Stage LAN Quarterfinals — Open Mic',
        gameTitle: 'Apex Legends',
        videoMode: 'tournament',
        posterUrl: GENERATED_ASSETS.liveStreamTournament,
        visibility: 'public',
        isLive: true,
        viewerCount: 1,
        startedAt: serverTimestamp(),
        updatedAt: serverTimestamp(),
      });
      writeCount += 1;
    }

    if (writeCount > 0) {
      await batch.commit();
    }
  } catch (err) {
    // Non-fatal: UI already renders local starter feed and stream fallbacks gracefully.
    console.warn('Starter seed skipped:', err);
  }
}
