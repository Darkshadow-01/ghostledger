# GhostLedger — Stage 1 Plan (Foundation, Zero-Knowledge Cleanup, Core Verification, High-ROI UX)

Plan gate: **no source file is modified until this document is approved.**
Written to `/var/home/darkshadow/.opencode/plan/` instead of `tasks/plan-stage1.md` because this
session is in Plan mode, which restricts writes to that directory. On approval, switch agents and
copy it into `tasks/plan-stage1.md`.

---

## 0. Ground truth (verified today, not from docs)

| Check | Command | Result |
|---|---|---|
| Tests | `npm test` | **42 tests / 18 suites / 42 pass / 0 fail** (34.2 s) |
| Lint | `npm run lint` | **0 errors, 0 warnings** (`svelte-check` + `tsc --noEmit`) |
| Build | `npm run build` | exit 0 |
| Security scan | `npm run security:scan` | "zero exposed files, zero secret leaks, zero unsafe DOM sinks" |
| Repo | `git status` | **not a git repository** — "clean tree" can only mean "no temp files/DBs left"; there is no diff to inspect |
| SQLite | `PRAGMA user_version` on `.data/ghostledger.db` | **1**, SQLite **3.51.2** (=> `ALTER TABLE ... DROP COLUMN` supported, 3.35+) |
| Local dev data | `SELECT COUNT(*) FROM users` | 5 users, **1 row** carries plaintext PII |
| Broker catalog | `BROKER_SPECS.length` | **100 specs: 38 `verified`, 62 `pending_inspection`** |

### Corrections to the brief (empirically, not by guesswork)

1. **"57 pending_inspection" is stale — it is 62.** Every count in the UI must be computed from
   `BROKER_SPECS` at runtime (`stats.pendingCount`), never hardcoded.
2. **`zip.ts` is a writer only.** There is no ZIP reader/extractor anywhere in the product
   (`buildStoreZip` + `exportVaultZipBundle` are the whole module). "ZIP-slip rejection" therefore
   has no code to reject *in*. The test we can honestly write is **producer-side**: CRC-32
   round-trip integrity + entry-name hygiene (no `../`, no absolute paths) on the archive we emit.
   Writing an extractor just to test rejecting it would be code nobody asked for.
3. **No statutory-deadline date arithmetic exists.** `notices.ts` returns
   `statutory_deadline_days` (45/30/30) but never computes a due date, so "deadline arithmetic
   across leap years and month boundaries" has no subject. Plan: add
   `computeStatutoryDeadline(from, jurisdiction)` in `notices.ts` **with a real caller** (the
   dossier prints "Response due: YYYY-MM-DD"), then property-test it. A test for dead code is not
   a test.
4. **`verifyLedgerChain` does not cover `entry.id`.** The canonical string is
   `prev_hash|seq|timestamp|action|broker_id|from_state|to_state|summary`. Mutating `id` is
   undetected. **Changing the formula now would invalidate every existing chain** (all stored
   `entry_hash` values), so this is recorded as an accepted, documented gap with a test that pins
   the current behavior — not silently "fixed".
5. **Server PII columns are already vestigial.** `ProfileView`/`ProfileOnboardingView` read
   `session.vault.profile`; the only reader of the SQLite columns is the
   `unlockFromServerUser` merge (`account-vault.ts:256-265`), which overwrites the vault *from*
   the server. The vault is already the source of truth — dropping the columns is low-risk, not a
   rewrite.

---

## 1. Gate decisions (need your answer before code)

| # | Decision | Recommendation | Why |
|---|---|---|---|
| D1 | **SMTP transport**: `nodemailer` (new dep) vs hand-rolled `server/smtp.ts` (~150 lines) | **`nodemailer`** | Node's stdlib has no SMTP client, so the "no dep for what the platform already provides" rule doesn't fire. This transports password-reset links: TLS upgrade, AUTH, multiline replies and timeouts are exactly the kind of protocol code you don't want to be the first person to test in production. `nodemailer` has zero runtime deps. The standing anti-goal allows a dep **with a written justification** — this is it. Fallback if you refuse the dep: hand-rolled client + a fake-SMTP-server test, switch criterion = anything beyond AUTH PLAIN/STARTTLS. |
| D2 | **Migration v2**: `DROP` the 4 PII columns vs empty-and-keep | **DROP** | `tasks/Plan.md` already recommends drop ("dead columns are future vulnerabilities"). Empty-and-keep leaves a writable plaintext PII surface that the next feature quietly re-uses. Sign-in reads only `password_hash` / `recovery_verifier_hash` / envelopes, so nothing breaks. |
| D3 | **MFA QR code**: no QR (show secret + `otpauth://` URI with copy button) vs add `qrcode` dep | **No QR in Stage 1** | Every authenticator supports manual key entry. An external QR image API would ship the TOTP secret to a third party — that violates the zero-telemetry invariant outright. A `qrcode` dep can be its own later gate. |
| D4 | **"Top High-Risk Brokers prioritized"** — there is no high-risk concept in the codebase today | **Deterministic priority sort** | Sort the visible list by: (2) active exposure `found`/`reappeared` -> (1) recheck overdue -> (0) everything else, stable within ties. Data-driven, transparent, no invented risk taxonomy. Alternative: skip reordering entirely (status tabs already surface action). |
| D5 | **E2E for batch queue + before/after evidence** | **Unit-test the pure logic, no browser framework** | Both are client-only Svelte UI. Covering them end-to-end means adding Playwright + a browser download. Instead: extract `pairBeforeAfter()` and `buildSweepQueue()` as pure functions and test them in Node; the modal's index advance stays trivial inline code. Server-side flows get a real HTTP e2e script. |

---

## 2. Wave 1 — P0 security fixes & core test verification

### P0-1 · Reset-token leak (`server.ts:465-509`)

**What's broken (verified):** the endpoint returns `resetToken`, `resetUrl`, `expiresAt` in the HTTP
body for known emails, and for unknown emails returns `issued:false` + "No local SQL account
matched that email address." — a token leak **and** an account-enumeration oracle in one response.
Nothing is ever emailed today: there is no mailer at all.

**Design — `server/mailer.ts` (new):**

```ts
export interface MailMessage { to: string; subject: string; text: string }
export interface Mailer { send(msg: MailMessage): Promise<void> }
export function createMailer(env: ServerEnvConfig): Mailer
```

Transport selection (config in `server/env.ts`, documented in `.env.example`):

| Condition | Transport |
|---|---|
| `SMTP_URL` set (`smtp://` / `smtps://`, optional `SMTP_USER` / `SMTP_PASS`, `SMTP_FROM`) | SMTP (D1) |
| `MAIL_OUTBOX_PATH` set (explicit dev/test opt-in) | **Outbox**: appends the message as one JSON line to that file. Default unset => never written. |
| neither | **Null transport**: drops the message, logs a `critical` security event "password reset requested but no mail transport configured" + a startup console warning. **Never writes the token anywhere.** |

Endpoint becomes:

```
lookup user -> always res.json({ ok: true })   // identical body, known or unknown
            -> then, only if the user exists, void mailer.send(...).catch(log)   // after response
```

- **Respond first, send after** — so known/unknown return at the same point (timing) and SMTP
  latency never sits on the request path. Mail failure is logged, never surfaced to the client.
- The `logEvent` summary stays token-free ("Single-use password reset link emailed").

**Client (`AuthViews.svelte`, `api-client.ts`):**
- `requestResetLinkOnServer` return type loses `resetToken` / `resetUrl` / `expiresAt`.
- `handleRequestResetLink` drops the `issuedReset` branch; both outcomes render the same notice:
  "If that email address is registered, a single-use link is on its way. It expires in 15 minutes."
- Delete the "Single-use reset link ready / Copy link / Open reset form now" panel
  (`AuthViews.svelte:950-1003`) and its state (`issuedReset`, `copiedResetUrl`,
  `issuedRemainingSec`). The `?reset_token=` -> `reset-confirm` flow is untouched and stays the way
  a real user lands on the form.

**Failing-first tests (`server/auth-reset.test.ts`):**
1. *(red)* known email -> 200, body is **exactly** `{ ok: true }`; `resetToken`, `resetUrl`,
   `issued`, `expiresAt`, `ttlMinutes` all `undefined`.
2. *(red)* unknown email -> 200, body **deep-equals** the known-email body (same keys, same shape).
3. *(red)* the raw token never appears in the child process stdout/stderr log stream.
4. *(red)* the raw token never appears in any `security_events.summary` row (open the test DB with
   `node:sqlite` after the request and scan).
5. *(green, flow preserved)* set `MAIL_OUTBOX_PATH` when spawning the server, read the token out of
   the outbox file, complete `reset-confirm` with the real recovery verifier -> 200. This replaces
   the current `issueResetToken()` helper, which *depends on* the leak.

---

### P0-2 · True zero-knowledge identity — SQLite migration v2

**Exact migration (appended to `SCHEMA_MIGRATIONS`):**

```ts
{
  version: 2,
  name: 'zero-knowledge-identity',
  up(db) {
    db.exec(`
      ALTER TABLE users DROP COLUMN first_name;
      ALTER TABLE users DROP COLUMN last_name;
      ALTER TABLE users DROP COLUMN city;
      ALTER TABLE users DROP COLUMN state;
    `);
  },
}
```

**Rollback / compatibility (already guaranteed by `runMigrations`, re-verified):** each migration
runs inside `BEGIN IMMEDIATE` ... `COMMIT`, with `PRAGMA user_version = N` stamped *inside* the same
transaction. If any `ALTER` fails, `ROLLBACK` restores the columns and `user_version` stays `1`, so
the DB boots at v1 and retries on next start. Fresh databases run v1 (creates the columns) then v2
(drops them) — v1 stays byte-identical as migration history, which also keeps the
pre-versioning-adoption path (`user_version 0`) working.

**Data-loss audit (plan gate, run before executing on any real DB):**

```sql
SELECT COUNT(*) FROM users
WHERE trim(first_name)<>'' OR trim(last_name)<>'' OR trim(city)<>'' OR trim(state)<>'';
```

The server **cannot** copy this into the vault — it has no key; that is the whole point of
zero-knowledge. So the column drop is destructive by design for the edge case "server PII exists
but `vault.profile` does not". Current local DB: **1 of 5 rows**. If that count is >0 on a DB that
matters, the fallback for that release is D2 = empty-and-keep (columns quarantined, zero reads and
zero writes) and the copy happens on the client's next save. The `Plan.md` kill criterion applies:
never ship a migration that can lose a real user's vault identity silently.

**Code touched (one coherent diff — claim and reality move together):**

| File | Change |
|---|---|
| `server/db.ts` | add v2; drop the 4 fields from `DbUserRow`; `createUser` INSERT without them; `updateUserVaultAndProfile` -> `updateUserVault` (deletes the 4 params **and** the "immutable once set" logic); `consumePasswordResetToken` collapses the `resetProfileNames` branch (field becomes dead — remove it from `db.ts`, `server.ts`, `api-client.ts`, `account-vault.ts:553`) |
| `server.ts` | `sanitizeUserResponse` returns only `id, email, accountEnvelope, vaultEnvelope`; `PUT /api/vault` stops parsing `firstName`/`lastName`/`city`/`state` |
| `src/types/ghostledger.ts` | `ServerUserPayload` loses the 4 fields; `UserProfile` gains `aliases?: string[]` |
| `src/lib/api-client.ts` | `syncVaultOnServer` loses the 4 params; `requestResetLinkOnServer` type shrinks (P0-1) |
| `src/lib/account-vault.ts` | `unlockFromServerUser` deletes the server->vault PII merge block (keep nothing — `user.email` is already the account email); `saveProfileInVault` stops sending names/city/state, persists `aliases` |
| `src/components/DashboardView.svelte:242-243` | "... verified specs · Zero server PII" -> **"... verified specs · identity stored only in your encrypted vault (zero server-side PII)"** |
| `src/components/LegalModal.svelte:107-111` | replace "First Name, Last Name, and Account Email are immutable ... City and State remain editable" with the truth: name and location never leave the browser; the server holds only your email, scrypt password hash, recovery-key verifier hash and encrypted envelopes |
| `src/components/ProfileView.svelte` / `ProfileOnboardingView.svelte` | add **Previous names / aliases** input (chips, stored only in `vault.profile.aliases`, capped at 20, each <= 80 chars). Primary legal name stays immutable via the existing `lockedFirstName`/`lockedLastName` logic — the audit trail keeps the legal name auditable, aliases unblock maiden names and typos |

**Failing-first tests (`server/migrations.test.ts`):**
1. *(red)* build a v1 DB, seed `first_name='Ada' last_name='Lovelace' city='London' state='UK'` +
   a user row -> `createDatabase` -> `user_version === LATEST_SCHEMA_VERSION (2)`; `SELECT *` has no
   `first_name` key; **file-byte grep** for `Ada`/`Lovelace`/`London` across `.db`, `.db-wal`,
   `.db-shm` returns **zero** hits (checkpoint/close first — WAL is why this matters; `secure_delete`
   is already ON).
2. *(red)* the migrated row still signs in: `email`, `password_hash`, `recovery_verifier_hash`,
   `account_envelope`, `vault_envelope` intact and byte-identical.
3. *(red)* a **new** `createUser` row contains no PII columns at all (assert exact column list from
   `PRAGMA table_info(users)`).
4. *(green)* `LATEST_SCHEMA_VERSION === 2`, re-boot is a no-op, existing rollback/idempotency cases
   still pass unchanged.
5. *(red, endpoint shape)* `GET /api/auth/session` -> `user` object has **exactly**
   `id, email, accountEnvelope, vaultEnvelope` (no PII keys leak back to the client).

---

### P1 · Verification debt — adversarial unit tests (all currently zero-coverage)

| New test file | Must prove (red first, then green) |
|---|---|
| `src/lib/state-machine.test.ts` | `confirmed_removed` **rejects**: no evidence; missing `after_submit`; `sha256` of wrong length (63/65 chars); empty `data_url`; `taken_at` **before** `submitted_at`; `submitted_at === null` (unlinkable capture). Also: every transition not in `ALLOWED_TRANSITIONS` throws `InvalidTransitionError`; a valid `after_submit` at/after submission is accepted; `submitted -> submitted` self-loop allowed, `not_scanned -> confirmed_removed` forbidden. |
| `src/lib/ledger-chain.test.ts` | build a real chain with an inline canonical-hash helper (duplicating the formula is the point: if the formula drifts, the fixture chain breaks). Then assert `verifyLedgerChain` returns `valid:false` for: mutated `summary`; mutated `timestamp`; broken `prev_hash`; reordered rows; deleted middle row; `seq` gap; and **pinned-known-gap**: mutating `id` alone is *not* detected (documents finding 0.4). Genesis chain of 3 entries returns `valid:true`. |
| `src/lib/notices.test.ts` | snapshot of the CCPA/GDPR/PDPA bodies (citation, `statutory_deadline_days` 45/30/30, deadline sentence present); profile-less input renders `[Data Subject Full Name]` rather than `undefined`; `computeStatutoryDeadline` property-tested: +45/+30/+30 days across **Feb 29 (leap year)**, Dec 31 -> Jan, month-end 31 -> 30-day month, and `now`-based default. |
| `src/lib/pdf.test.ts` | output starts `%PDF-1.4`, ends `%%EOF`; parse `startxref`, walk the xref table and assert **every offset points at `N 0 obj`** (real structural check, not a substring check); multi-page dossiers produce `/Count N` matching the pages; `escapePdfText` neutralises `(`, `)`, `\`; dossier contains the statutory deadline date. |
| `src/lib/zip.test.ts` | round-trip: `buildStoreZip` -> minimal test-side central-directory parser -> every entry's stored CRC-32 equals the header CRC and the payload bytes match; local/central signatures `0x04034b50` / `0x02014b50`, EOCD `0x06054b50`; `exportVaultZipBundle` entry names contain **no** `..`, no leading `/`, no backslash (producer-side ZIP-slip hygiene — no extractor exists, see 0.2). |

Also add the mutation sanity check Gate G2 asks for: each new suite is run against a deliberately
corrupted fixture at least once during development (recorded in the gate log).

**Wave 1 gate (G1):** `npm test && npm run lint && npm run build && npm run security:scan`, plus
the PII byte-grep on a seeded temp DB and a reset-request fuzz (known vs unknown email -> identical
JSON shape).

---

## 3. Wave 2 — account-takeover defense & UX friction

### P1-2 · TOTP MFA — dependency decision (standing anti-goal requires justification)

**Recommendation: hand-rolled RFC 6238 in `server/totp.ts` (~50 lines), no dependency.**
Justification: the required surface is fixed and tiny — base32 decode, HMAC-SHA1, 8-byte big-endian
counter, dynamic truncation, 6 digits, +/-1 step window. Node's `crypto` already provides HMAC-SHA1;
GhostLedger ships **zero** crypto libraries beyond Node built-ins today and the brand is auditable
minimalism. `otpauth` would be justified only if we needed its URI/QR/provisioning extras (D3 says
we don't). **Switch criterion (empirical):** if `server/totp.test.ts` cannot pass the official
vectors below, or the module exceeds ~80 lines, adopt `otpauth` immediately and record why.

**Official vectors the test must assert verbatim** (RFC 6238 Appendix B, SHA-1, secret
`12345678901234567890` = base32 `GEZDGNBVGY3TQOJQGEZDGNBVGY3TQOJQ`, 6-digit codes, 30 s step):

| T (s) | counter | expected |
|---|---|---|
| 59 | 1 | `942870` |
| 1111111109 | 37037036 | `070818` (leading zero — pad) |
| 1111111111 | 37037037 | `140504` |
| 1234567890 | 41152263 | `890059` |
| 2000000000 | 66666666 | `692790` |
| 20000000000 | 666666666 | `653531` |

Plus: +/-1 step window accepted, +/-2 rejected, non-numeric/short codes rejected, `timingSafeEqual`
comparison.

**Schema — migration v3 (same `BEGIN IMMEDIATE` wrapper):**

```sql
CREATE TABLE user_mfa (
  user_id     TEXT PRIMARY KEY REFERENCES users(id) ON DELETE CASCADE,
  secret_b64  TEXT NOT NULL,
  enabled_at  INTEGER,              -- NULL = enrolled but not yet verified
  created_at  INTEGER NOT NULL
);
CREATE TABLE mfa_recovery_codes (
  id TEXT PRIMARY KEY,
  user_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  code_hash TEXT NOT NULL UNIQUE,   -- sha256(normalized code): 50-bit codes, no scrypt needed
  used_at INTEGER,
  created_at INTEGER NOT NULL
);
CREATE TABLE mfa_challenges (                    -- mirrors password_resets exactly
  id TEXT PRIMARY KEY,
  user_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  token_hash TEXT UNIQUE NOT NULL,
  expires_at INTEGER NOT NULL,                   -- 5 minutes
  used_at INTEGER,
  created_at INTEGER NOT NULL
);
```

**Endpoints (all reuse the existing CSRF / rate-limit / logging patterns):**

| Route | Behavior |
|---|---|
| `POST /api/auth/mfa/setup` | auth required -> generates 20-byte secret, stores `enabled_at = NULL`, returns `{ secret, otpauthUri }` (manual-entry/copy, D3) |
| `POST /api/auth/mfa/enable` | auth required + valid TOTP -> `enabled_at = now`, issues **10** recovery codes (`XXXXX-XXXXX`), returned once |
| `POST /api/auth/mfa/disable` | auth required + valid password -> deletes `user_mfa` + codes |
| `POST /api/auth/signin` | if MFA enabled -> **no session cookie, no envelopes**: `{ mfaRequired: true, challengeToken }` (single-use, 5-min `mfa_challenges` row, token stored hashed). Password-only path unchanged otherwise |
| `POST /api/auth/mfa/challenge` | `{ challengeToken, code }` *or* `{ challengeToken, recoveryCode }` -> consumes the challenge (single-use), verifies, then issues the normal session cookie + envelopes. Recovery code marks `used_at`; when the last one is used the account is prompted to regenerate |
| `GET /api/auth/sessions` | `{ sessions: [{ id, ip, user_agent, created_at, last_seen_at, expires_at, current }] }` — never `token_hash` |
| `DELETE /api/auth/sessions/:id` | revoke one owned session (404 if not yours), logs `session_revoked` |
| `DELETE /api/auth/sessions` | revoke **all except current** -> powers "Sign out other devices" |

Rate limiting: dedicated `createRateLimiter({ bucketName: 'api_mfa', windowMs: 15min, max: 10 })`
on the challenge route (brute-force), on top of the existing `api_auth` limiter on sign-in.
Challenges are single-use and expire in 5 minutes, so a stolen token is worthless after one try.

**Out of scope, recorded as an observation (not Stage 1):** `GET /api/auth/reset-validate` returns
the vault envelopes to a holder of a reset token alone. Envelopes are useless without the password
or recovery key (they are wrapped), so this is not a P0 — but it deserves its own review.

**Idle vault auto-lock (client):**
- New `zeroSession(session)` in `src/lib/account-vault.ts`: `session.masterKeyBytes.fill(0)` before
  the reference is dropped. Honest comment: the `CryptoKey` cannot be zeroed (non-extractable key
  handle), only dereferenced — we do not claim otherwise.
- `App.svelte`: activity listeners (`pointerdown`, `keydown`, `wheel`, `touchstart`,
  `visibilitychange`) reset a timer; on expiry call `handleLockVault()` (already signs out
  server-side and sets `session = null`). Setting persisted at `ghostledger.autolock.v1`:
  **5 / 15 / 30 / 60 / Never minutes, default 15**, exposed as a select in ProfileView -> Security pane.
- Test: `zeroSession` leaves every byte `0x00`, twice in a row, without throwing.

**Failing-first tests:**
- `server/totp.test.ts` — RFC vectors above (red until the implementation matches).
- `server/mfa.test.ts` (spawns the server like `vault-sync.test.ts`): enroll -> sign-in returns
  `mfaRequired` **with no cookie and no envelopes** -> correct code signs in -> wrong code rejected
  -> 11th attempt inside the window returns 429 -> recovery code works exactly **once** -> a second
  use of the same challenge token fails -> `DELETE /api/auth/sessions/:id` then replaying the
  revoked cookie returns 401 -> "sign out other devices" leaves the current cookie working and kills
  the other -> MFA-disabled account still follows the old path (regression).
- `server/sessions.test.ts` — same file: list shape, ownership (user B cannot revoke user A's
  session), current-session flag.

---

### UX polish (4 items, each with a pure-function test where logic exists)

1. **Hide `pending_inspection` noise** — `DashboardView.svelte`: `let showPending = $state(false)`;
   `filteredSpecs` drops `spec.spec_status !== 'verified'` unless toggled. **All** counts (`stats`,
   `categoryCounts`, `statusTabs`) derive from the same visible base list so the numbers can never
   disagree. Toggle button beside Batch Pre-Flight: `Show unverified / pending inspection
   ({stats.pendingCount})` (renders **62** today, computed at runtime). Header line 242-243 no
   longer advertises the noise.
2. **Before/After evidence pairing** — `BrokerDetailView.svelte:394-417`: extract
   `pairBeforeAfter(evidence)` -> `src/lib/evidence-pair.ts`. For each `after_submit` item, pair it
   with the latest `scan_found` whose `taken_at <= after.taken_at`; render a two-column
   **Before | After** card with both hashes; unpaired items render as today. Tested in
   `src/lib/evidence-pair.test.ts` (paired, out-of-order, orphan before, orphan after).
3. **Unified Exposure Risk Score** — new `src/lib/risk-score.ts`, one function used by **both**
   `DashboardView` and `ExposureView` so they can never diverge:

   ```
   A = records in state 'found' or 'reappeared'          (active listings)
   O = records where isRecheckDue(record, now)           (overdue rechecks)
   B = exposure.findings.length                          (breaches — see honesty note)

   score = min(100, 4*A + 2*O + 3*B)

   bands: 0 -> Clear · 1-24 Low · 25-49 Elevated · 50-74 High · 75-100 Critical
   ```

   Honesty note rendered in the UI: **suppression does not reduce the score** — hiding a finding is
   not remediating it, so `B` counts every finding regardless of `visibility`. The formula and the
   band table are printed next to the number (transparency is the brand).
   Tested in `src/lib/risk-score.test.ts`: empty vault -> 0/Clear; each term in isolation; the cap
   at 100; every band edge (0, 1, 24, 25, 49, 50, 74, 75); identical input -> identical output.
4. **Guided batch queue** — `src/lib/sweep-queue.ts`: `buildSweepQueue(specs, records, profile,
   mode)` = preflight-ready specs, ordered by the D4 priority rule. `DashboardView`'s Batch
   Pre-Flight summary gains **Start guided sweep (N)** -> `App.svelte` holds
   `sweepQueue`/`sweepIndex`, opens `PauseModal` for the current broker, and on Continue **or**
   Abort advances to the next; `PauseModal` shows `Broker 2 of 5 · next: BeenVerified` plus an
   **End sweep** action. Tested in `src/lib/sweep-queue.test.ts` (filters blocked brokers, priority
   order, empty queue).

---

## 4. File manifest

**Wave 1 — create:** `server/mailer.ts`, `src/lib/state-machine.test.ts`,
`src/lib/ledger-chain.test.ts`, `src/lib/notices.test.ts`, `src/lib/pdf.test.ts`,
`src/lib/zip.test.ts`.
**Wave 1 — edit:** `server.ts`, `server/env.ts`, `server/db.ts`, `.env.example`,
`server/auth-reset.test.ts`, `server/migrations.test.ts`, `src/lib/api-client.ts`,
`src/lib/account-vault.ts`, `src/lib/notices.ts`, `src/types/ghostledger.ts`,
`src/components/AuthViews.svelte`, `src/components/DashboardView.svelte`,
`src/components/LegalModal.svelte`, `src/components/ProfileView.svelte`,
`src/components/ProfileOnboardingView.svelte`.

**Wave 2 — create:** `server/totp.ts`, `server/totp.test.ts`, `server/mfa.test.ts`,
`src/lib/risk-score.ts` + `.test.ts`, `src/lib/evidence-pair.ts` + `.test.ts`,
`src/lib/sweep-queue.ts` + `.test.ts`, `tasks/e2e-stage1.ts`.
**Wave 2 — edit:** `server.ts`, `server/db.ts` (v3), `server/env.ts`, `.env.example`,
`src/lib/account-vault.ts` (`zeroSession`), `src/lib/api-client.ts`, `src/App.svelte`,
`src/components/AuthViews.svelte`, `src/components/ProfileView.svelte`,
`src/components/DashboardView.svelte`, `src/components/BrokerDetailView.svelte`,
`src/components/ExposureView.svelte`, `src/components/PauseModal.svelte`.

**Dependency additions:** `nodemailer` only (D1), runtime, in `dependencies`.

---

## 5. Execution order & gates

```
Step 0  this plan -- approval -->
Step 1  Wave 1.1 P0-1 (red -> mailer -> green)
        Wave 1.2 P0-2 (red -> migration v2 + copy + aliases -> green)
        Wave 1.3 P1 tests (5 suites, red -> minimal fix -> green)
        G1: test + lint + build + security:scan + PII byte-grep + reset fuzz
Step 2  Wave 2.1 TOTP (RFC vectors first) -> migration v3 -> endpoints -> challenge UI
        Wave 2.2 sessions endpoints + ProfileView UI -> idle auto-lock + zeroSession
        Wave 2.3 UX x4 (pure functions first, then markup)
        G2: test + lint + build + security:scan + tasks/e2e-stage1.ts
Step 3  e2e script (temp DB under /tmp/opencode, removed in `finally`):
        signup -> MFA enroll -> sign-in requires code -> v2 zero-plaintext SQLite check
        -> session revoke (old cookie 401) -> reset-request (no token in JSON, outbox round-trip)
        -> account delete. Batch queue + before/after are client-only: covered by unit tests (D5).
        Report exact test counts and command outputs; leave the tree free of temp files/DBs.
```

Expected suite count: 18 -> **~28** (42 -> roughly 110+ tests). Actual numbers reported at the
gate, never estimated.

**Standing kill criteria:** any migration that risks vault identity loss freezes behind D2's
empty-and-keep fallback; any TOTP vector failure switches us to `otpauth` in the same commit; no
CAPTCHA bypass, no telemetry, no new dependency beyond D1.
