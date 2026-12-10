# Security Specification — Robo Baby AI

## 1. Data Invariants
1. **Strict User Isolation (PII & Private Memory)**: A user can only read, create, update, or delete their own `/users/{userId}` document, `/users/{userId}/conversations/{conversationId}`, and `/users/{userId}/conversations/{conversationId}/messages/{messageId}` records. Blanket user listing (`allow list` on `/users`) is strictly denied.
2. **Verified Identity**: All write operations require `request.auth != null && request.auth.token.email_verified == true`.
3. **Immutable Ownership & Timestamps**: `uid`, `ownerId`, and `createdAt` cannot be modified after creation. Server time (`request.time`) is enforced on `createdAt` and `updatedAt`.
4. **Master Gate Relational Integrity**: Conversations require an existing parent user profile (`exists` / `existsAfter`). Messages require an existing parent conversation (`exists` / `existsAfter`).
5. **Bounded Payloads & Strict Schemas**: Every string, array, map, and ID has strict `.size()` and regex bounds (`^[a-zA-Z0-9_\-]+$`) to prevent shadow fields and resource exhaustion.

## 2. "Dirty Dozen" Adversarial Payloads
1. Cross-user profile read (`/users/otherUid` read by `uidA`) -> `PERMISSION_DENIED`.
2. User collection listing (`list /users`) -> `PERMISSION_DENIED`.
3. Unverified email write (`email_verified: false` creating `/users/uidA`) -> `PERMISSION_DENIED`.
4. Identity spoofing (`uidA` writing `/users/uidA` with `uid: "uidB"`) -> `PERMISSION_DENIED`.
5. Shadow field injection (`uidA` adding `isAdmin: true` to `/users/uidA`) -> `PERMISSION_DENIED`.
6. Timestamp forgery (`createdAt` set to past client timestamp instead of `request.time`) -> `PERMISSION_DENIED`.
7. Oversized ID poisoning (`conversationId` of 500 chars or containing spaces/slashes) -> `PERMISSION_DENIED`.
8. Oversized message text (`text.size() > 8000`) -> `PERMISSION_DENIED`.
9. Unbounded sources array (`sources.size() > 10`) -> `PERMISSION_DENIED`.
10. Immutable field mutation (updating `ownerId` or `createdAt` on a conversation) -> `PERMISSION_DENIED`.
11. Message tampering (updating an existing message after creation) -> `PERMISSION_DENIED`.
12. Unscoped query / cross-user conversation list (`list /users/uidB/conversations` by `uidA`) -> `PERMISSION_DENIED`.
