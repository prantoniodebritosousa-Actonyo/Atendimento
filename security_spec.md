# Security Specification — 90-Day Conversation Cloud Persistence

## 1. Data Invariants
1. Every document lives under `/users/{userId}` and is strictly isolated to `request.auth.uid == userId` with `request.auth.token.email_verified == true`.
2. A `ConversationMessage` document cannot exist without a valid parent `Atendimento` document owned by the same `userId` (`exists()` / `get()` Master Gate).
3. `ownerId`, `atendimentoId`, and `createdAt` are immutable after creation.
4. `createdAt` and `updatedAt` must strictly match `request.time` (no forged client timestamps).
5. `retentionDays` must be at least `90` (3 months) and at most `3650`.
6. Every string field is bounded by `.size() <= MAX` matching `firebase-blueprint.json` verbatim. No base64 image blobs are stored in Firestore.
7. Shadow/extra keys are rejected on both `create` (`hasOnly`) and `update` (`affectedKeys().hasOnly(...)`).
8. Unauthenticated requests and cross-user reads/lists/writes are unconditionally denied.

## 2. The "Dirty Dozen" Attack Payloads
1. Unauthenticated `get`/`list` on `/users/u1/atendimentos`.
2. Authenticated user `u2` attempting `get` on `/users/u1/atendimentos/atend-1` (PII leak).
3. Authenticated user `u2` attempting `list` on `/users/u1/atendimentos` (cross-user scrape).
4. User `u1` with `email_verified: false` creating an `Atendimento`.
5. User `u1` creating an `Atendimento` with `ownerId: "u2"` (Identity Spoofing).
6. User `u1` injecting a shadow field `{ isAdmin: true }` during `create` or `update`.
7. User `u1` passing an invalid ID (`"../bad/id"` or 200-char junk string) for `atendimentoId`.
8. User `u1` injecting a 500KB string into `personName` or `text` (Resource Poisoning).
9. User `u1` forging `createdAt` or `updatedAt` to a past date instead of `request.time`.
10. User `u1` setting `retentionDays: 1` (below 90-day minimum) or invalid `status`.
11. User `u1` updating `ownerId` or `createdAt` on an existing `Atendimento` or `ConversationMessage`.
12. User `u1` creating a `ConversationMessage` under a non-existent `atendimentoId` (Orphaned Write) or with mismatched `atendimentoId`.
