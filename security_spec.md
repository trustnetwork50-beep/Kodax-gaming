# Kodax Security Specification

## 1. Data Invariants
1. Public gamer profiles (`/users/{userId}`) and directory entries (`/gamerDirectory/{userId}`) never contain PII (`email`, `phone`, `address`); private settings live exclusively in `/users/{userId}/private/{settingId}` and liked-post indexes live in `/users/{userId}/likedPosts/{postId}`, readable and writable only by `request.auth.uid == userId`.
2. Every post (`/posts/{postId}`), comment, live comment, and chat message (`/chats/{chatId}/messages/{messageId}`) MUST carry `authorId` or `senderId` strictly equal to `request.auth.uid` on creation, and `createdAt == request.time`.
3. Likes on `/posts/{postId}/likes/{userId}` and `/users/{userId}/likedPosts/{postId}` are atomically coupled to `/posts/{postId}.likeCount` (+/-1) via `existsAfter` / `getAfter` checks.
4. Direct and Group WhatsApp-style chats (`/chats/{chatId}` and `/chats/{chatId}/messages/{messageId}`) enforce membership gates: private chats are only readable by `request.auth.uid in participantIds`, and sending messages requires `isChatParticipant(chatId)`.
5. Path variables (`userId`, `postId`, `commentId`, `streamId`, `chatId`, `messageId`) are validated with `isValidId()` (`^[a-zA-Z0-9_\-]+$`, max 128 chars).
6. All strings enforce explicit `.size()` bounds and `keys().hasOnly(...)` rejects shadow fields.

## 2. The "Dirty Dozen" Adversarial Payloads
1. **Identity Spoofing on Post**: Creating `/posts/p1` with `authorId: "victim_uid"` while signed in as `attacker_uid` -> `PERMISSION_DENIED`.
2. **Shadow Field Injection on Profile**: Creating `/users/attacker_uid` with extra field `isAdmin: true` -> `PERMISSION_DENIED`.
3. **PII Leak Attempt**: Reading `/users/victim_uid/private/settings` as `attacker_uid` -> `PERMISSION_DENIED`.
4. **Oversized ID Poisoning**: Creating `/posts/aaaa...200chars` -> `PERMISSION_DENIED` (`isValidId` fails).
5. **Unverified Email Write**: Creating a post with `request.auth.token.email_verified == false` -> `PERMISSION_DENIED`.
6. **Client Timestamp Forgery**: Creating `/posts/p2` with `createdAt: Timestamp(2020-01-01)` instead of `request.time` -> `PERMISSION_DENIED`.
7. **Orphaned Like Counter Manipulation**: Updating `/posts/p1` `likeCount: 9999` without atomic `likes/{uid}` creation -> `PERMISSION_DENIED`.
8. **Non-Participant Private Chat Message**: Creating `/chats/c1/messages/m1` when `attacker_uid` is NOT in `participantIds` -> `PERMISSION_DENIED`.
9. **Unauthorized Private Chat Read**: Reading `/chats/dm_a_b` as a third-party `attacker_uid` -> `PERMISSION_DENIED`.
10. **Immutable Author Hijack**: Updating `/posts/p1` to change `authorId` or `createdAt` -> `PERMISSION_DENIED`.
11. **Oversized Content DoW**: Creating a comment with `text` > 500 characters -> `PERMISSION_DENIED`.
12. **Blanket User List Scraping**: Listing `/users` collection -> `PERMISSION_DENIED`.
