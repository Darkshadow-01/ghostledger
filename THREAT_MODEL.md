# GhostLedger Threat Model

**Core invariant:** client-side, zero-knowledge encryption. The server holds only scrypt
verifiers, an account email, and AES-256-GCM envelopes it cannot open. It stores **no plaintext
profile PII** (since schema v2), emits no telemetry, and every removal claim is backed by a
hash-chained, locally verifiable audit log.

**Trust boundary:** everything inside `vault_envelope` / `account_envelope` is trusted only after
client decryption and schema validation. Anything crossing the boundary (HTTP JSON, cookies,
security-event summaries, the mail outbox) is untrusted output and is asserted free of secrets by
`server/*.test.ts`.

## Residual gaps — known, consciously accepted

### 1. Ledger hash does not bind the entry `id`

`verifyLedgerChain` accepts entries whose `id` was rewritten (finding 0.4). Forged, reordered or
edited entries are still rejected; only the `id` label is unbound. Fixing it changes the hash
pre-image and therefore needs a versioned vault migration — tracked in
`tasks/followup-ledger-id-hash.md`. Pinned by `src/lib/ledger-chain.test.ts`.

## Closed in Stage 1

| Gap | Resolution |
| --- | --- |
| P0-1 reset token returned in HTTP JSON, logs and `security_events` | Generic `{ ok: true }` for known *and* unknown addresses; raw token leaves the process only through `server/mailer.ts` (`SMTP_URL` / `MAIL_OUTBOX_PATH`). Pinned by `server/reset-request-leak.test.ts` + G1 fuzz. |
| P0-2 plaintext PII in server storage | Migration v2 drops `first_name` / `last_name` / `city` / `state`, gated by a mandatory pre-migration audit that aborts (never silently destroys) when a row's PII cannot be proven mirrored in `vault.profile`. Raw-byte grep in G1 confirms zero surviving plaintext. |

## Closed in Phase 1 (security P0s)

| Gap | Resolution |
| --- | --- |
| Residual gap 1: `GET /api/auth/reset-validate` disclosed both envelopes and the raw email to a reset-token holder (P0-1) | Response is now `{ valid, maskedEmail, expiresAt, remainingSeconds }` only; envelopes egress solely through `reset-confirm`, gated by the scrypt recovery verifier via the new `POST /api/auth/reset-challenge` (same pattern as the existing `recover-offline` challenge). Pinned by `server/auth-reset-validate.test.ts`. |
| TOTP seeds stored as raw base64 in `user_mfa.secret_b64` (P0-2) | AES-256-GCM at rest (`v1:iv:tag:ct`) under an HKDF-SHA256 key from `MFA_ENCRYPTION_KEY` — production refuses to boot without a ≥32-char value. Legacy plaintext rows re-encrypt on first read; a decrypt failure reads as an invalid code (recovery codes remain the escape hatch). Pinned by `server/mfa.test.ts`. |
| Pause/capture Resume buttons were light-DOM buttons: page script could synthesize a click and end the pause (P0-3) | Buttons live in a closed shadow root behind an `event.isTrusted` gate; page script cannot reach them by any selector. Harness clicks by coordinates (CDP input is trusted). Pinned by the eval check "pause overlay cannot be resumed by a page-context click" (80 checks / 74 flows). |
| Single 50k row cap let an anonymous probe flood evict attributed `security_events` audit rows (P0-4) | Per-class prune budgets: newest 50k attributed rows and newest 10k anonymous rows independently — total stays bounded, the audit trail cannot be flushed by noise. Pinned by `server/db-retention.test.ts`. |
