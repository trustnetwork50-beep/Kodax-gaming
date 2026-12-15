import {
  collection,
  doc,
  serverTimestamp,
  setDoc,
  writeBatch,
} from 'firebase/firestore';
import { db, handleFirestoreError, OperationType } from '../firebase';
import { DmPrivacy, UserProfile, VALIDATION_LIMITS } from '../types';

export interface FollowTargetSummary {
  uid: string;
  displayName: string;
  handle: string;
  avatarUrl?: string;
}

export async function followUser(
  currentUserId: string,
  currentProfile: UserProfile,
  target: FollowTargetSummary
): Promise<void> {
  if (!currentUserId || !target.uid || target.uid === currentUserId) return;

  const myName = (currentProfile.displayName || 'Player').slice(
    0,
    VALIDATION_LIMITS.DISPLAY_NAME_MAX
  );
  const myHandle =
    currentProfile.handle && currentProfile.handle.length >= 2
      ? currentProfile.handle.slice(0, VALIDATION_LIMITS.HANDLE_MAX)
      : 'kodax_player';
  const targetName = (target.displayName || 'Player').slice(
    0,
    VALIDATION_LIMITS.DISPLAY_NAME_MAX
  );
  const targetHandle =
    target.handle && target.handle.length >= 2
      ? target.handle.slice(0, VALIDATION_LIMITS.HANDLE_MAX)
      : 'kodax_player';

  const followingRef = doc(db, 'users', currentUserId, 'following', target.uid);
  const followerRef = doc(db, 'users', target.uid, 'followers', currentUserId);

  const followingPayload: Record<string, unknown> = {
    userId: currentUserId,
    targetUserId: target.uid,
    displayName: targetName,
    handle: targetHandle,
    createdAt: serverTimestamp(),
  };
  if (target.avatarUrl && target.avatarUrl.length <= VALIDATION_LIMITS.MEDIA_URL_MAX) {
    followingPayload.avatarUrl = target.avatarUrl;
  }

  const followerPayload: Record<string, unknown> = {
    userId: target.uid,
    followerId: currentUserId,
    displayName: myName,
    handle: myHandle,
    createdAt: serverTimestamp(),
  };
  if (
    currentProfile.avatarUrl &&
    currentProfile.avatarUrl.length <= VALIDATION_LIMITS.MEDIA_URL_MAX
  ) {
    followerPayload.avatarUrl = currentProfile.avatarUrl;
  }

  try {
    const batch = writeBatch(db);
    batch.set(followingRef, followingPayload);
    batch.set(followerRef, followerPayload);
    await batch.commit();

    // Send follow notification
    const notifRef = doc(collection(db, 'users', target.uid, 'notifications'));
    const notifPayload: Record<string, unknown> = {
      recipientId: target.uid,
      actorId: currentUserId,
      actorName: myName,
      actorHandle: myHandle,
      type: 'follow',
      snippet: `${myName} started following you`,
      read: false,
      createdAt: serverTimestamp(),
    };
    if (
      currentProfile.avatarUrl &&
      currentProfile.avatarUrl.length <= VALIDATION_LIMITS.MEDIA_URL_MAX
    ) {
      notifPayload.actorAvatar = currentProfile.avatarUrl;
    }
    void setDoc(notifRef, notifPayload).catch(() => {});
  } catch (error) {
    handleFirestoreError(
      error,
      OperationType.WRITE,
      `users/${currentUserId}/following/${target.uid}`
    );
  }
}

export async function unfollowUser(
  currentUserId: string,
  targetUserId: string
): Promise<void> {
  if (!currentUserId || !targetUserId || targetUserId === currentUserId) return;

  const followingRef = doc(db, 'users', currentUserId, 'following', targetUserId);
  const followerRef = doc(db, 'users', targetUserId, 'followers', currentUserId);

  try {
    const batch = writeBatch(db);
    batch.delete(followingRef);
    batch.delete(followerRef);
    await batch.commit();
  } catch (error) {
    handleFirestoreError(
      error,
      OperationType.DELETE,
      `users/${currentUserId}/following/${targetUserId}`
    );
  }
}

export function canStartDirectMessage(
  targetDmPrivacy: DmPrivacy | undefined,
  isMutualFollow: boolean
): boolean {
  if (targetDmPrivacy === 'mutuals') {
    return isMutualFollow;
  }
  return true;
}
