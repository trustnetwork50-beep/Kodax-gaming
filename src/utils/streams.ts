import {
  collection,
  deleteDoc,
  doc,
  getDocs,
  limit,
  query,
  serverTimestamp,
  updateDoc,
  where,
  writeBatch,
} from 'firebase/firestore';
import { db } from '../firebase';
import { LiveStream } from '../types';

export const LIVE_HEARTBEAT_INTERVAL_MS = 35_000;
export const LIVE_STALE_TIMEOUT_MS = 2 * 60 * 1000;

export function extractTimestampMs(val: unknown): number | undefined {
  if (!val || typeof val !== 'object') return undefined;
  const maybe = val as { toMillis?: () => number };
  if (typeof maybe.toMillis === 'function') {
    const ms = maybe.toMillis();
    return Number.isFinite(ms) ? ms : undefined;
  }
  return undefined;
}

export function isStreamFreshlyLive(
  stream: Pick<LiveStream, 'id' | 'isLive' | 'startedAtMs' | 'updatedAtMs' | 'isStarter'>,
  nowMs: number = Date.now()
): boolean {
  if (!stream.isLive || stream.isStarter || stream.id.startsWith('starter-stream-')) {
    return false;
  }
  const lastPulseMs = stream.updatedAtMs ?? stream.startedAtMs;
  if (!Number.isFinite(lastPulseMs) || lastPulseMs <= 0) {
    return false;
  }
  return nowMs - lastPulseMs <= LIVE_STALE_TIMEOUT_MS;
}

export async function terminateStreamDocument(streamId: string): Promise<void> {
  try {
    const commentsSnap = await getDocs(
      query(collection(db, 'streams', streamId, 'comments'), limit(100))
    ).catch(() => null);

    if (commentsSnap && !commentsSnap.empty) {
      const batch = writeBatch(db);
      commentsSnap.docs.forEach((commentDoc) => {
        batch.delete(commentDoc.ref);
      });
      await batch.commit().catch(() => {});
    }

    await deleteDoc(doc(db, 'streams', streamId));
  } catch {
    try {
      await updateDoc(doc(db, 'streams', streamId), {
        isLive: false,
        updatedAt: serverTimestamp(),
      });
    } catch {
      // Ignore if already deleted or unauthorized
    }
  }
}

export async function cleanupStaleLiveStreamsForActor(options: {
  uid?: string | null;
  isAdmin?: boolean;
  excludeStreamId?: string | null;
  nowMs?: number;
}): Promise<number> {
  const { uid, isAdmin = false, excludeStreamId = null, nowMs = Date.now() } = options;
  if (!uid && !isAdmin) return 0;

  try {
    const q = isAdmin
      ? query(collection(db, 'streams'), limit(100))
      : query(collection(db, 'streams'), where('hostId', '==', uid), limit(25));

    const snap = await getDocs(q);
    if (snap.empty) return 0;

    let cleaned = 0;
    for (const d of snap.docs) {
      if (excludeStreamId && d.id === excludeStreamId) continue;
      const data = d.data() as Record<string, unknown>;
      const startedAtMs = extractTimestampMs(data.startedAt) ?? 0;
      const updatedAtMs = extractTimestampMs(data.updatedAt) ?? startedAtMs;
      const isLive = Boolean(data.isLive);

      const stale =
        !isLive ||
        d.id.startsWith('starter-stream-') ||
        !isStreamFreshlyLive(
          {
            id: d.id,
            isLive,
            startedAtMs,
            updatedAtMs,
          },
          nowMs
        );

      if (stale) {
        await terminateStreamDocument(d.id);
        cleaned += 1;
      }
    }

    return cleaned;
  } catch {
    return 0;
  }
}

export async function adminPurgeAllStreams(): Promise<number> {
  const snap = await getDocs(query(collection(db, 'streams'), limit(100)));
  if (snap.empty) return 0;

  let removed = 0;
  for (const d of snap.docs) {
    await terminateStreamDocument(d.id);
    removed += 1;
  }
  return removed;
}
