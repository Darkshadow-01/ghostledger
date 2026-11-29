# Authentication KDF audit & PBKDF2 iteration migration

Status: audit complete, phases 0–2 shipped and tested. Date: 2026-11-28.

## 1. Audit — which KDF each authentication path uses

GhostLedger splits key derivation across two stacks. **PBKDF2 is client-side only**; the
server never runs it.

### Client: PBKDF2-HMAC-SHA256 (WebCrypto, `src/lib/crypto.ts`)

Purpose: derive an AES-256-GCM key that *wraps* the 32-byte vault master key. There are
**two independent wraps** per account — one under the password, one under the offline
recovery key — each with its own salt, IV and iteration count.

| # | Authentication path | Function (`src/lib/account-vault.ts`) | Wrap read | Wrap written | Count written |
|---|---|---|---|---|---|
| 1 | Sign-up | `createLocalAccount` | — | password + recovery | `PBKDF2_ITERATIONS` (600k) both |
| 2 | Sign-in unlock | `unlockFromServerUser` | password | — | — |
| 3 | Sign-in KDF upgrade | `upgradePasswordWrapIfLegacy` | password | password | 600k (recovery frozen) |
| 4 | Offline recovery | `recoverAccountOffline` | recovery | password | 600k (recovery frozen) |
| 5 | Timed reset confirm | `completeTimedPasswordReset` | recovery | password | 600k (recovery frozen) |
| 6 | Password change | `changeLocalPassword` | password | password | 600k (recovery frozen) |
| 7 | Recovery-key rotation | `rotateRecoveryKey` | password | recovery | 600k (password frozen) |
| 8 | Vault wipe confirmation | `wipeLocalAccountAndVault` | password | — | — |

### Server: scrypt (N=16384, r=8, p=1, `server/db.ts`)

| Path | Function |
|---|---|
| Password authentication (signup/signin/change/reset/recover) | `hashSecretScrypt` / `verifySecretScrypt` |
| Recovery-verifier proof (server-side hash of the client verifier) | `hashSecretScrypt` / `verifySecretScrypt` |
| Single-use reset token verifier | `verifySecretScrypt` (`server.ts` reset-confirm) |

### Other (neither PBKDF2 nor scrypt)

- Recovery verifier **before** it reaches the server: single SHA-256 over a namespaced string
  (`computeRecoveryVerifier`, client). The server then scrypts it for storage, and the
  reset link token is verified through `verifySecretScrypt`, so no verifier sits in the
  database as a bare digest.
- Session tokens / CSRF: HMAC-SHA256 + `crypto.randomBytes` (`server/security.ts`).

## 2. Iteration policy

- `PBKDF2_ITERATIONS = 600_000` — the OWASP 2023 floor for PBKDF2-HMAC-SHA256
  (previous value: 210,000).
- Each wrap carries **its own** count: `password_iterations` / `recovery_iterations`
  on the account envelope. A wrap is never re-derived or verified under a count other
  than the one it was created with — doing so is a decryption failure, not a hardening.
- Envelopes created before this schema have one shared `iterations` field applying to both
  wraps. `passwordWrapIterations()` / `recoveryWrapIterations()` fall back to it, so every
  pre-existing account keeps opening without modification.
- When only one wrap is re-written, the other wrap's count is **frozen explicitly** into its
  per-wrap field before the shared legacy field moves — this is what makes it safe for the
  shared field to change meaning over time.

## 3. Migration plan

| Phase | What | State |
|---|---|---|
| 0 | Per-wrap iteration fields + legacy fallback; freeze-on-partial-rewrite | shipped, tested (`src/lib/kdf-migration.test.ts`) |
| 1 | New wraps at ≥600k (signup, password change, recovery rotation, recovery/reset re-wraps) | shipped, tested |
| 2 | **Upgrade on sign-in**: when the password wrap is below target, re-wrap it at 600k with the password just presented and persist via `PUT /api/vault` (`accountEnvelope` field). The recovery wrap is untouched — re-wrapping it requires the recovery key, which sign-in does not have. Failure never blocks sign-in; the upgrade retries next sign-in. | shipped, tested |
| 3 | Recovery-wrap upgrade for accounts that never rotate their key | deferred — see "Why this is acceptable" |

Compatibility guarantees:

- **Existing users**: sign-in continues to work unchanged (unwrap uses the stored count),
  then the password wrap silently reaches 600k on that same sign-in. Offline recovery,
  timed reset, password change and rotation all work before, during and after upgrade.
- **Server**: envelope contents are opaque to the server; only the client parses them.
  `PUT /api/vault` validates the field is JSON ≤6 MB like every other envelope write.
- **Rollback (client)**: a pre-upgrade client reads the legacy shared `iterations` field.
  For an upgraded envelope that field matches the (upgraded) password wrap, so password
  sign-in still works; recovery-key flows would fail against the not-yet-upgraded recovery
  wrap until the account is rotated forward. Roll back the client before rolling back
  envelopes if that matters.
- **Rollback (schema)**: migrations are additive (v1 is the baseline schema) and run in a
  transaction that stamps `PRAGMA user_version` only on success; an old build's
  `CREATE … IF NOT EXISTS` schema bootstrap reads a migrated database unchanged. There are
  no destructive schema changes to roll back — restore from backup if a migration must be undone.

### Why phase 3 is deferred

The recovery wrap is protected by a 100-bit secret (`GL-` + 20 symbols from a 32-symbol
alphabet); PBKDF2 cost is not the binding constraint against offline guessing of that key.
It still reaches the current count the next time the recovery key is used or rotated
(`rotateRecoveryKey` writes `PBKDF2_ITERATIONS`), so the gap closes naturally without a
mechanism that would have to ship the recovery key to sign-in.

## 4. Evidence

| Claim | Test |
|---|---|
| Targets ≥600k; per-wrap fallback semantics | `src/lib/kdf-migration.test.ts` → "PBKDF2 iteration policy" |
| Password change / recovery rotation on a legacy account keep the untouched wrap open | same file → "credential changes on a legacy account" |
| Sign-up wraps both at 600k | same file → "new account creation" |
| Sign-in upgrades exactly once, preserves recovery wrap, tolerates offline failure | same file → "opportunistic upgrade on sign-in" |
| `PUT /api/vault` persists / preserves / rejects | `server/vault-sync.test.ts` |
| Migration stamping, legacy adoption with data intact, transactional rollback, resume + idempotence | `server/migrations.test.ts` |

Run everything: `npm test`.
