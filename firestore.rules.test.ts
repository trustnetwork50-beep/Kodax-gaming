/**
 * Payload-First Security TDD specification for Kodax Firestore Rules.
 * Verifies the 12 adversarial payloads map to expected PERMISSION_DENIED invariants.
 */

export interface DirtyDozenCase {
  id: number;
  name: string;
  path: string;
  operation: 'get' | 'list' | 'create' | 'update' | 'delete';
  expected: 'PERMISSION_DENIED';
}

export const DIRTY_DOZEN_CASES: DirtyDozenCase[] = [
  { id: 1, name: 'Identity Spoofing on Post', path: '/posts/p1', operation: 'create', expected: 'PERMISSION_DENIED' },
  { id: 2, name: 'Shadow Field Injection on Profile', path: '/users/attacker', operation: 'create', expected: 'PERMISSION_DENIED' },
  { id: 3, name: 'Private Settings Read by Non-Owner', path: '/users/victim/private/settings', operation: 'get', expected: 'PERMISSION_DENIED' },
  { id: 4, name: 'Oversized Document ID Poisoning', path: '/posts/' + 'a'.repeat(160), operation: 'create', expected: 'PERMISSION_DENIED' },
  { id: 5, name: 'Unverified Email Write', path: '/posts/p_unverified', operation: 'create', expected: 'PERMISSION_DENIED' },
  { id: 6, name: 'Forged Timestamp on Create', path: '/posts/p_forged_time', operation: 'create', expected: 'PERMISSION_DENIED' },
  { id: 7, name: 'Non-Atomic LikeCount Inflation', path: '/posts/p1', operation: 'update', expected: 'PERMISSION_DENIED' },
  { id: 8, name: 'Non-Participant Private Chat Message', path: '/chats/c1/messages/m1', operation: 'create', expected: 'PERMISSION_DENIED' },
  { id: 9, name: 'Unauthorized Private DM Read', path: '/chats/dm_a_b', operation: 'get', expected: 'PERMISSION_DENIED' },
  { id: 10, name: 'Immutable AuthorId Mutation', path: '/posts/p1', operation: 'update', expected: 'PERMISSION_DENIED' },
  { id: 11, name: 'Oversized Comment Text DoW', path: '/posts/p1/comments/c1', operation: 'create', expected: 'PERMISSION_DENIED' },
  { id: 12, name: 'Blanket User Directory Listing', path: '/users', operation: 'list', expected: 'PERMISSION_DENIED' },
];
