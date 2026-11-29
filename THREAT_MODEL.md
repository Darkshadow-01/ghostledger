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

### 1. `GET /api/auth/reset-validate` discloses envelopes to a reset-token holder

*Recorded as an observation during Stage 1 planning (P0-1/P0-2 work). Deliberately not fixed in
Stage 1.*

The endpoint returns `accountEnvelope`, `vaultEnvelope`, `email` and expiry to anyone holding a
valid, unexpired single-use reset token:

```json
{ "valid": true, "email": "...", "expiresAt": ..., "accountEnvelope": "...", "vaultEnvelope": "..." }
```

**Why it is not a P0:** both envelopes are password/recovery-key wrapped with PBKDF2-derived keys —
without the password or the recovery key they are inert ciphertext. Leaking them exposes metadata
(envelope sizes, KDF iteration counts, wrap salts/IVs), not dossier contents.

**Why it still matters:** the token is minted by email possession alone (15-minute, single-use),
so email compromise yields an offline password-guessing target (KDF-wrapped blob + salt) plus
pattern-of-life metadata. The chain of possession is: mailbox → token → envelopes → offline KDF
work.

**Accepted until:** a dedicated review that either (a) drops the envelopes from this response and
makes `reset-confirm` the only envelope egress, or (b) binds envelope delivery to proof of the
recovery verifier. (a) is the cheaper and preferred direction.

### 2. Ledger hash does not bind the entry `id`

`verifyLedgerChain` accepts entries whose `id` was rewritten (finding 0.4). Forged, reordered or
edited entries are still rejected; only the `id` label is unbound. Fixing it changes the hash
pre-image and therefore needs a versioned vault migration — tracked in
`tasks/followup-ledger-id-hash.md`. Pinned by `src/lib/ledger-chain.test.ts`.

## Closed in Stage 1

| Gap | Resolution |
| --- | --- |
| P0-1 reset token returned in HTTP JSON, logs and `security_events` | Generic `{ ok: true }` for known *and* unknown addresses; raw token leaves the process only through `server/mailer.ts` (`SMTP_URL` / `MAIL_OUTBOX_PATH`). Pinned by `server/reset-request-leak.test.ts` + G1 fuzz. |
| P0-2 plaintext PII in server storage | Migration v2 drops `first_name` / `last_name` / `city` / `state`, gated by a mandatory pre-migration audit that aborts (never silently destroys) when a row's PII cannot be proven mirrored in `vault.profile`. Raw-byte grep in G1 confirms zero surviving plaintext. |
