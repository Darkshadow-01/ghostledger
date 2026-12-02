# Project Architecture Audit — GhostLedger

**Audit date:** 2026-12-02
**Commit:** `2d2c078` (feat(phase6): complete the pivot and upgrade the compliance engine)
**Method:** direct source inspection, gate re-execution, static dependency graph (graphify AST).
**Verification status of the project itself:**

| Gate | Command | Result |
|---|---|---|
| Unit/integration tests | `npm test` | **433 passed / 0 failed, 107 suites, 46.4 s** (re-run by auditor) |
| Type + Svelte check | `npm run lint` | **0 errors, 0 warnings** (re-run by auditor) |
| Static dependency graph | graphify AST | 1553 nodes / 3268 edges / 115 communities |
| Security scan | `npm run security:scan` | *not re-run in this audit* |
| Browser E2E suites | `tasks/e2e-*.ts` | *not re-run in this audit* |
| Live broker automation | `tasks/live-spike.ts --live` | **0/5 reached first gate** (project's own record, `docs/PIVOT-MEMO.md`) |

Nothing in this document is taken from the README without independent confirmation in source or in a gate re-run. Where a claim is only documented but not re-executed, it is labelled.

---

## 1. System map

```
┌──────────────────────────────────────────────────────────────────────┐
│ Browser (Svelte 5 SPA, no SSR)                                       │
│                                                                      │
│  App.svelte ──► DashboardView / ExposureView / BrokerDetailView      │
│             ├─► LedgerView / ProfileView / AuthViews                 │
│             └─► CommandLauncher, PauseModal, DeleteAccountModal      │
│                                                                      │
│  src/lib/crypto.ts ── PBKDF2-SHA256(600k) ──► AES-256-GCM master key │
│  src/lib/account-vault.ts ── vault envelope (opaque) ─────────────┐  │
│  src/lib/state-machine.ts ── evidence-gated transitions           │  │
│  src/lib/ledger-chain.ts ── SHA-256 hash chain                    │  │
│  src/lib/pdf.ts ── %PDF-1.4 dossier, images as /XObject           │  │
│                                                                   │  │
│  Optional MV3 extension (VITE_EXPERIMENTAL_EXTENSION=1, off)      │  │
└───────────────────────────────────────────────────────────────────┼──┘
                      │ HTTPS, JSON, session cookie + CSRF          │
                      ▼                                             │
┌───────────────────────────────────────────────────────────────────▼──┐
│ Express 4, single Node process (server.ts, 1,349 lines)              │
│                                                                      │
│  security headers + strict CORS + HTTPS enforcement + file guard     │
│  rate limiters: general 180/min, auth 12/15min, mfa 10/15min,        │
│                 exposure 10/min                                      │
│  auth: scrypt verifiers, opaque session tokens (hashed at rest)      │
│  MFA: TOTP, AES-GCM at rest under HKDF(MFA_ENCRYPTION_KEY)           │
│  scheduler: recheck digest (boolean + 2 timestamps only)             │
│  static dist/ serving, SPA fallback                                  │
└──────────────────────────────────────────────────────────────────────┘
                      │ node:sqlite (single file)
                      ▼
┌──────────────────────────────────────────────────────────────────────┐
│ users(id, email, password_hash, recovery_verifier_hash,              │
│       account_envelope, vault_envelope, recheck flags, timestamps)   │
│ sessions, password_resets, security_events, user_mfa,                │
│ mfa_recovery_codes, mfa_challenges, evidence_blobs                   │
└──────────────────────────────────────────────────────────────────────┘
```

**No outbound network path exists in the server** except the optional HIBP breach lookup (`server/exposure.ts`) and the SMTP mailer (`server/mailer.ts`). There is no scraper, no broker API client, no job queue, no payment provider, and no analytics.

---

## 2. Frontend architecture

- **Framework:** Svelte 5 runes, compiled by Vite 8, styled with Tailwind v4. No router library: five views (`dashboard | exposure | detail | ledger | profile`) in `src/lib/routes.ts`, switched in `App.svelte`.
- **State:** a single decrypted vault object in memory (`UnlockedSession`), mutated through `src/lib/account-vault.ts`. Auto-lock in `src/lib/auto-lock.ts`.
- **Component inventory (17):** App, TopBar, MobileBottomBar, Dashboard, Exposure, BrokerDetail, Ledger, Profile, ProfileOnboarding, AuthViews, CommandLauncher (⌘K), PauseModal, DeleteAccountModal, LegalModal, StatusIndicator, SkeletonLoader, AppFooter.
- **Evidence rendering:** `evidence-blobs.ts`, `evidence-pair.ts`, `evidence-helper.ts`, `pdf.ts`, `sanitize.ts`.
- **Accessibility present:** ARIA live regions, tablist semantics, focus trap (`focus-trap.ts`), `prefers-reduced-motion` block in `src/index.css`, `sr-only` labels. Not audited with a screen reader or automated axe run in this pass.

---

## 3. Backend architecture

26 routes in one file. Grouped:

| Group | Routes | Auth boundary |
|---|---|---|
| Public | `GET /api/health`, `POST /auth/signup`, `POST /auth/signin`, `POST /auth/mfa/challenge`, `POST /auth/recover-offline`, `POST /auth/reset-request`, `GET /auth/reset-validate`, `POST /auth/reset-challenge`, `POST /auth/reset-confirm` | pre-auth CSRF, per-bucket rate limit |
| Session | `GET /auth/session`, `POST /auth/signout`, `GET/DELETE /auth/sessions[/:id]` | cookie session |
| Vault | `PUT /api/vault`, `PUT/GET /api/evidence-blob/:sha256` | cookie session, ownership check on blob |
| MFA | `GET /auth/mfa`, `POST /auth/mfa/setup`, `/enable`, `/disable` | cookie session |
| Account | `POST /auth/change-password`, `/auth/rotate-recovery`, `DELETE /api/account` | cookie session + rate limit |
| Ops | `GET /api/security/events`, `GET /api/recheck-alerts` | cookie session |

**Consistent patterns that are genuinely good:**
- `asyncRoute()` wrapper so no rejection escapes to an unhandled handler.
- `requirePreAuthCsrf` on every pre-session mutating route.
- Reset flow never returns a token in JSON; the raw token leaves the process only via `mailer.ts` (pinned by `server/reset-request-leak.test.ts`).
- Reset envelope egress requires a scrypt recovery-verifier challenge (`/auth/reset-challenge`), same pattern as offline recovery.
- Per-class retention budgets for `security_events` so anonymous noise cannot evict attributed audit rows (`server/db-retention.test.ts`).

**Structural criticism:** `server.ts` is a 1,349-line god module with 69 graph edges — the single highest-degree node in the codebase by a wide margin. All 26 routes, middleware wiring, env validation, static serving and the scheduler live in it. This is the main maintainability risk and the reason a second developer would slow down rather than speed up.

---

## 4. Database architecture

`node:sqlite`, WAL implied by the `-wal`/`-shm` ignore rules; migrations are linear and idempotent (`server/db.ts`, `server/migrations.test.ts`).

| Table | Holds | Sensitivity |
|---|---|---|
| `users` | email, scrypt password hash, scrypt recovery verifier, **two AES-256-GCM envelopes** | email is the only PII; envelopes are opaque |
| `sessions` | hashed token, CSRF token, IP, UA, expiry, last-seen | pseudonymous metadata |
| `password_resets` | hashed token, expiry, used-at | pseudonymous |
| `security_events` | event type, severity, IP, UA, summary | pseudonymous; two retention classes |
| `user_mfa` | TOTP secret **encrypted** (`v1:iv:tag:ct`) | encrypted |
| `mfa_recovery_codes` | hashed codes | hashed |
| `mfa_challenges` | short-lived challenge state | ephemeral |
| `evidence_blobs` | client-encrypted blobs keyed by SHA-256 | opaque ciphertext |

**Schema note:** the `CREATE TABLE users` still declares `first_name`, `last_name`, `city`, `state`, and migration v2 drops them. Functionally correct (new DBs get the columns then drop them), but it is a confusing artefact: a reader of the schema sees plaintext PII columns that do not exist at runtime. Confirmed by the migration branch at `server/db.ts:247` and by `THREAT_MODEL.md`'s raw-byte grep claim.

**Zero-PII claim: holds at rest.** The server cannot decrypt `vault_envelope`/`account_envelope`; no route parses them. Verified by reading every route handler.

**Zero-knowledge claim: holds only against the server operator, not against XSS.** The vault key material is in page memory after unlock, so any same-origin script execution is a total vault compromise. The CSP (`server/security.ts:255`) is `default-src 'self'` with `object-src 'none'` and `base-uri 'self'` — solid — but `frame-ancestors` allows `https://*.google.com` and `https://*.googleusercontent.com` for AI Studio embedding. That is a broader framing allowlist than a privacy product should ship with in production.

---

## 5. Cryptographic architecture

```
password ──PBKDF2-SHA256(600k, per-account salt)──► KEK_password
recovery key ──PBKDF2-SHA256(independent iterations)──► KEK_recovery
                          │
                          ├── wraps ──► master key (AES-256-GCM)
                          │                 │
                          │                 ├── vault_envelope  (profile, brokers, ledger, evidence index)
                          │                 └── account_envelope (recovery metadata)
                          │
server stores: scrypt(password_hash), scrypt(recovery_verifier_hash), both envelopes
```

- Independent iteration counts per credential, persisted, upgraded only on credential change — never silently reinterpreted (`docs/auth-kdf-migration.md`, `src/lib/kdf-migration.test.ts`).
- Recovery key rotation is a first-class route (`POST /auth/rotate-recovery`).
- `.glvault` backup = PBKDF2 600k + AES-256-GCM over the compliance ZIP, with iteration bounds (100k–2M) to stop a hostile file demanding unbounded KDF work (`src/lib/glvault.ts`).
- Evidence blobs are content-addressed by SHA-256 and encrypted client-side before upload.

**This is the strongest part of the product.** It is also the part competitors structurally cannot copy without giving up their operating model.

---

## 6. Data lifecycle

1. Signup: client derives keys, creates both envelopes, sends only email + scrypt hashes + envelopes.
2. Session: opaque token, hashed at rest, cookie `HttpOnly`/`SameSite`, CSRF token per session.
3. Unlock: passphrase → KEK → unwrap master key → decrypt vault in memory → auto-lock timer.
4. Mutation: in-memory vault mutated, re-encrypted, `PUT /api/vault` replaces the envelope wholesale.
5. Deletion: `DELETE /api/account` cascades sessions, resets, MFA rows, events, blobs.
6. Export: ZIP (plaintext, for third parties) or `.glvault` (encrypted, for transport). Restore requires password **and** the literal word `RESTORE`, then re-verifies bounds, per-file SHA-256, and the ledger chain.

**Gap:** deletion is a DB cascade, not a documented cryptographic erasure procedure. There is no key-destruction step and no statement about SQLite page remnants / WAL / backups. For a product whose pitch is "we cannot read your data", the *deletion* story should be as rigorous as the *storage* story. It is not, yet.

---

## 7. Removal lifecycle

State machine in `src/lib/state-machine.ts`, enforced client-side:

```
not_scanned → not_found | found
found       → not_found | submitted | awaiting_email
submitted   → submitted | awaiting_email | confirmed_removed | reappeared
awaiting_email → submitted | awaiting_email | confirmed_removed | reappeared
confirmed_removed → not_found | confirmed_removed | reappeared
reappeared  → not_found | submitted | reappeared | awaiting_email
```

`validateConfirmationEvidence` requires: an evidence item of the confirmation kind, captured **after** `submitted_at`, with a matching SHA-256. Without it the transition throws `MissingConfirmationEvidenceError`. This is real enforcement, not UI decoration — covered by `src/lib/state-machine.test.ts` (part of the 433 green tests).

**What it proves:** that the *user* recorded a credible artefact.
**What it does not prove:** that the *broker* actually removed the record. There is no independent probe, no broker response parsing, no third-party confirmation. This distinction must survive into all marketing copy.

---

## 8. Monitoring lifecycle

- `recheck_days` per broker spec (typically 90), `isRecheckDue()` in the state machine.
- `sweep-queue.ts` orders work: active exposure (2) → overdue recheck (1) → rest (0), filtered by preflight readiness.
- Opt-in email digest: `server/scheduler.ts` reads **only** `recheck_alerts_enabled`, `next_recheck_at`, `last_digest_sent_at`; the email body is a fixed string plus an optional app URL. No broker ids, no counts, no names. This is the correct design for a zero-knowledge product and is better than most competitors' notification privacy.

**Gap:** a "recheck due" reminder is not reappearance detection. Nothing re-queries the broker. The user is told to go look; the product does not look.

---

## 9. Integration architecture

| Integration | Direction | Status |
|---|---|---|
| HIBP API v3 | server → HIBP | optional, key-gated; fallback is a paste-back parser |
| SMTP / mail outbox | server → relay | implemented, null transport fallback |
| MV3 extension bridge | SPA ↔ extension | implemented, experimental, hidden, off by default |
| Broker APIs | — | none |
| Payments | — | none |
| Public API | — | none |
| Webhooks | — | none |

---

## 10. Deployment architecture

- Single Node process, serves `dist/`, SQLite on local disk (`.data/ghostledger.db`).
- Env documented in `.env.example`, all variables have working defaults; only `MFA_ENCRYPTION_KEY` is mandatory in production.
- `TRUST_PROXY` defaults to one hop in production — a sensible, documented choice with a test.
- **No** container/Compose/Helm/manifest in the repo, no health-check-driven orchestration config, no backup job, no restore runbook, no metrics/tracing/alerting, no structured log shipping. Observability is `security_events` rows only.

---

## 11. Maturity classification

| # | Capability | Classification | Basis |
|---|---|---|---|
| 1 | Client-side AES-256-GCM vault | **IMPLEMENTED AND VERIFIED** | source + 433 tests |
| 2 | Independent password/recovery KDF params + migration | **IMPLEMENTED AND VERIFIED** | `kdf-migration.test.ts` |
| 3 | Zero plaintext PII server-side | **IMPLEMENTED AND VERIFIED** | every handler read; schema v2 migration |
| 4 | TOTP MFA + recovery codes + session revocation | **IMPLEMENTED AND VERIFIED** | `mfa.test.ts`, routes |
| 5 | Evidence-gated state machine | **IMPLEMENTED AND VERIFIED** | `state-machine.test.ts` |
| 6 | Hash-chained audit ledger | **IMPLEMENTED BUT NOT FULLY VERIFIED** | chain verified by tests; entry `id` is unbound (documented residual gap) |
| 7 | Statutory dossier PDF with embedded evidence | **IMPLEMENTED AND VERIFIED** | `pdf.test.ts` (re-ran in the 433) |
| 8 | ZIP export / strict restore | **IMPLEMENTED AND VERIFIED** | `zip-import.test.ts` |
| 9 | Broker catalog (67 verified / 33 retired) | **PARTIALLY IMPLEMENTED** | static snapshot in `brokers.ts`; no live re-audit |
| 10 | Broker discovery / scanning | **NOT IMPLEMENTED** | no scraper, no broker query client |
| 11 | Removal request submission | **NOT IMPLEMENTED** | self-service links only |
| 12 | Removal verification against broker state | **NOT IMPLEMENTED** | user-supplied evidence only |
| 13 | Reappearance detection | **PARTIALLY IMPLEMENTED** | scheduling + reminder; no rescan |
| 14 | HIBP breach lookup | **IMPLEMENTED AND VERIFIED** | `server/exposure.ts`, `exposure.test.ts` |
| 15 | Email digest notifications | **IMPLEMENTED AND VERIFIED** | `recheck-digest.test.ts` |
| 16 | Billing / plans / entitlements | **NOT IMPLEMENTED** | no table, no provider |
| 17 | Family / household accounts | **NOT IMPLEMENTED** | single-user schema |
| 18 | Executive / high-risk protection tier | **NOT IMPLEMENTED** | — |
| 19 | Public API / integrations | **NOT IMPLEMENTED** | — |
| 20 | Passkeys / WebAuthn | **NOT IMPLEMENTED** | no dependency |
| 21 | Live broker automation | **UI ONLY / NOT FUNCTIONAL** (hidden) | 0/5 live spike |
| 22 | International operations | **PARTIALLY IMPLEMENTED** | jurisdiction deadlines only (CCPA/GDPR/PDPA) |
| 23 | Mobile app | **NOT IMPLEMENTED** | responsive web only |
| 24 | Accessibility conformance | **UNKNOWN** | ARIA present; no axe/WCAG audit run |
| 25 | Backup / DR / observability | **NOT IMPLEMENTED** | README documents none |
| 26 | SOC 2 / ISO 27001 | **NOT IMPLEMENTED** | none claimed |

---

## 12. Architectural findings (ranked)

| ID | Severity | Finding | Evidence |
|---|---|---|---|
| A-1 | P1 | `server.ts` is a 1,349-line god module (69 graph edges, highest in repo); every route, middleware and scheduler is coupled in one file | graphify god nodes; file length |
| A-2 | P1 | Deletion is a DB cascade with no documented cryptographic erasure or WAL/backup remnant policy | `DELETE /api/account`; no doc |
| A-3 | P1 | Catalog is a static snapshot of 100 US-only rows with no re-audit pipeline; opt-out URLs rot and the "verified" label silently decays | `src/lib/brokers.ts` |
| A-4 | P2 | Ledger entry `id` unbound in the hash pre-image (forgery of the label only) | `THREAT_MODEL.md` residual gap 1; needs versioned vault migration |
| A-5 | P2 | `frame-ancestors` permits `*.google.com` / `*.googleusercontent.com` in a zero-knowledge app | `server/security.ts:266` |
| A-6 | P2 | 2-file import cycle `account-vault.ts ↔ zip-import.ts` | graphify import-cycle report |
| A-7 | P2 | No observability: no metrics, tracing, error aggregation, or alerting; only `security_events` | repo inspection |
| A-8 | P2 | No backup/restore runbook for the SQLite file; `.data/` is gitignored and unbacked | `.gitignore`, no docs |
| A-9 | P3 | `users` still declares retired plaintext PII columns before the v2 drop | `server/db.ts:142`, `:247` |
| A-10 | P3 | graphify merged two distinct `tokens` symbols (extraction artefact); treat graph node names as approximate | graphify output |

---

## 13. What is genuinely strong

1. **Key hierarchy with independent KDF parameters and an upgrade path.** Most consumer privacy apps do not do this; most do not even do client-side encryption.
2. **Enforced evidence gating.** The state machine refuses unsupported claims in code, not in copy. No competitor audited in this report documents an equivalent.
3. **Zero-PII server with a tested leak boundary.** The reset-token leak fix and the digest design are the kind of work that only shows up after someone has actually threat-modelled the product.
4. **Honest pivot.** `docs/PIVOT-MEMO.md` records a 0/5 live failure and removes the claim. That is rarer and more valuable than any feature in this document.

---

*Evidence standard: file paths and line numbers refer to commit `2d2c078`. Claims marked "not re-run" are the project's own and were not independently executed for this audit.*
