# GhostLedger — Technical Requirements Document

> **Status:** Approved · Phase C Complete  
> **Last updated:** 2026-11-19  
> **Decisions locked:** SQLCipher · Headed Playwright · 15-min vault lock · Hash-chained audit ledger · Drift canary (opt-in, never a gate)

---

## 1. Architecture Principle: Local-First, No Exceptions

```
┌──────────────────────────────────────────────────────────────┐
│                     User's Machine Only                       │
│                                                              │
│  apps/web (Next.js, localhost:3000)                          │
│       │                                                      │
│       ▼                                                      │
│  packages/runner  ──→  Playwright (headed, local)            │
│       │                    │                                  │
│       │              [broker site]  ◀── only outbound        │
│       │                    │                                  │
│       │            pause_for_human                           │
│       │                    │                                  │
│       ▼                    ▼                                  │
│  packages/core  ──→  vault.db (SQLCipher encrypted)          │
│                       ~/.ghostledger/screenshots/              │
└──────────────────────────────────────────────────────────────┘
         ▲ Zero data flows outward except to broker sites
```

**Network policy:** The runner connects only to the specific broker URLs declared in the YAML spec. No analytics, no crash reporting, no update checks.

---

## 2. Encrypted SQLite Vault

### 2.1 Encryption

- **Library:** `better-sqlite3` + `@journeyapps/sqlcipher` (SQLCipher page-level encryption).
- **Key derivation:** Argon2id (`argon2` package), `m=65536, t=3, p=4`. Salt + schema version stored in the plaintext `vault.meta.json` beside the DB (plaintext salt is safe; derived key is never stored).
- **Passphrase lifetime:** Held in memory only; vault re-locks after **15 minutes of inactivity**. Zeroed from memory on lock.
- **Vault location:** `~/.ghostledger/vault.db` (user's home dir; path is configurable via `GHOSTLEDGER_VAULT_PATH` env var).

### 2.2 Schema

```sql
-- Vault metadata lives OUTSIDE the encrypted DB in vault.meta.json:
-- { "saltHex": "<hex>", "createdAt": <unix_ms>, "version": <SCHEMA_VERSION> }
-- SCHEMA_VERSION = 4; bump it when the encrypted schema changes and
-- migrateSchema() applies the delta (v4 adds audit_log hash columns).

-- Profile (one row)
CREATE TABLE profile (
  id          TEXT PRIMARY KEY DEFAULT 'singleton',
  name_first  TEXT NOT NULL,
  name_last   TEXT NOT NULL,
  name_middle TEXT,
  email       TEXT NOT NULL,
  dob_year    INTEGER,
  dob_month   INTEGER,
  dob_day     INTEGER,
  created_at  INTEGER NOT NULL,
  updated_at  INTEGER NOT NULL
);

-- Known addresses (multiple historical)
CREATE TABLE addresses (
  id         TEXT PRIMARY KEY,
  city       TEXT NOT NULL,
  state      TEXT NOT NULL,
  zip        TEXT,
  street     TEXT,
  is_current INTEGER NOT NULL DEFAULT 0
);

-- Phone numbers
CREATE TABLE phones (
  id     TEXT PRIMARY KEY,
  number TEXT NOT NULL,
  label  TEXT
);

-- Broker removal records (no PII — only broker IDs and states)
-- Valid states are enforced by Zod + transitionState(), never raw SQL.
CREATE TABLE broker_records (
  id           TEXT PRIMARY KEY,
  broker_id    TEXT NOT NULL UNIQUE,
  state        TEXT NOT NULL,
  found_at     INTEGER,
  submitted_at INTEGER,
  confirmed_at INTEGER,
  recheck_due  INTEGER,
  notes        TEXT,
  created_at   INTEGER NOT NULL,
  updated_at   INTEGER NOT NULL
);

-- Screenshot evidence (paths only; files on disk, no PII in paths).
-- sha256 is computed on attach; the confirmation-evidence gate re-hashes
-- the file and rejects a mismatch (tampering) or a NULL hash (legacy row).
CREATE TABLE evidence (
  id               TEXT PRIMARY KEY,
  broker_record_id TEXT NOT NULL REFERENCES broker_records(id) ON DELETE CASCADE,
  kind             TEXT NOT NULL CHECK(kind IN (
                     'before_scan','after_submit','recheck')),
  file_path        TEXT NOT NULL,
  taken_at         INTEGER NOT NULL,
  sha256           TEXT
);

-- Hash-chained audit ledger (Phase C). Insertion order (rowid ASC) is the
-- chain order: entry_hash = sha256(prev_hash + "\n" + canonicalJSON(
-- {action, broker_id, timestamp, details})). Genesis prev_hash is "0"*64.
-- verifyLedgerChain() walks rowid ASC and reports the first broken id.
CREATE TABLE audit_log (
  id          INTEGER PRIMARY KEY AUTOINCREMENT,
  action      TEXT NOT NULL,
  broker_id   TEXT,
  timestamp   INTEGER NOT NULL,
  details     TEXT,
  prev_hash   TEXT NOT NULL,
  entry_hash  TEXT NOT NULL
);
```

---

## 3. Zero-PII Boundary & Threat Model

| Threat | Mitigation |
|---|---|
| PII leaked to broker site via URL | Runner uses POST body/form fields; never encodes PII in query params |
| PII in screenshot filenames | Filenames: `{uuid}-{kind}.png` only |
| PII in error logs | Errors caught at boundary; PII fields replaced with `[REDACTED]` |
| PII in browser history/cache | Playwright uses isolated context per run; profile wiped after session |
| Vault key brute-forced | Argon2id key derivation; vault is ciphertext without passphrase |
| Vault copied off device | SQLCipher-encrypted; still useless without passphrase |
| Runner exfiltrating PII | Open source; network restricted to declared broker URLs; intercepted in eval mode |
| Supply-chain attack | No auto-update; checksums in `package-lock.json`; minimal deps |

---

## 4. BrokerSpec — Zod Schema

```typescript
// packages/core/src/schemas/broker-spec.ts
import { z } from 'zod';

const SelectorStep = z.object({
  action:      z.enum(['fill', 'click', 'select', 'wait', 'screenshot']),
  selector:    z.string().min(1),
  value:       z.string().optional(),       // template: {{name_first}}, {{city}}, etc.
  description: z.string().min(1),
  timeout_ms:  z.number().int().positive().default(10_000),
});

const PauseStep = z.object({
  action:      z.literal('pause_for_human'),
  reason:      z.enum(['captcha', 'identity_verification', 'final_submit', 'email_check']),
  instruction: z.string().min(10),           // shown verbatim in the pause modal
});

const Step = z.discriminatedUnion('action', [
  SelectorStep.extend({ action: z.enum(['fill', 'click', 'select', 'wait', 'screenshot']) }),
  PauseStep,
]);

/** Classification rule: selector present after search_flow ⇒ listing found. */
const FoundIf = z.object({
  selector:    z.string().min(1),
  description: z.string().min(1),
});

export const BrokerSpec = z.object({
  id:            z.string().regex(/^[a-z0-9-]+$/),
  name:          z.string().min(1),
  url_base:      z.string().url(),
  opt_out_type:  z.enum(['email', 'web_form', 'captcha_gated']),
  found_if:      FoundIf.optional(),         // requireFoundIf() throws without it
  search_flow:   z.array(Step).min(1),
  opt_out_flow:  z.array(Step).min(1),
  recheck_days:  z.number().int().min(1).default(30),
  notes:         z.string().optional(),
});

export type BrokerSpec = z.infer<typeof BrokerSpec>;
```

Validation helpers enforce the safety invariants: `requireFoundIf()` (a scan can
never silently default to `found`), `getPauseSteps()`, and
`assertSafetyInvariants()` (every opt-out flow must gate final submit; a
`captcha_gated` spec must include a `captcha` pause).

---

## 5. State Machine

```
         ┌──────────┐
         │ not_found│◀──────────────────────────┐
         └────┬─────┘                           │
              │ scan finds record               │ recheck: not found
         ┌────▼─────┐                     ┌─────┴──────┐
         │   found  │                     │ reappeared │
         └────┬─────┘                     └────────────┘
              │ human confirms + runner submits     ▲
         ┌────▼──────┐                             │
         │ submitted │─────────────────────────────┘ (recheck: found again)
         └────┬──────┘
              │
     ┌────────┴───────────┐
     │                    │
┌────▼──────┐    ┌────────▼────────┐
│confirmed_ │    │ awaiting_email  │
│  removed  │    └────────┬────────┘
└─────┬─────┘             │ user confirms email link clicked
      │              ┌────▼─────┐
      │              │confirmed_│
      └──────────────│ removed  │
                     └──────────┘
```

All transitions are **explicit typed functions** in `packages/core/src/state-machine.ts`. Invalid transitions throw `InvalidTransitionError`. No direct SQL `UPDATE` on `state`.

### 5.1 Recheck classification (`resolveScanTarget`)

A re-scan never blindly overwrites history. `resolveScanTarget(currentState, listing)`
returns the target state, or `null` when state must NOT change:

- `confirmed_removed`/`awaiting_email`/`submitted` + clean recheck (`not_found`) → **unchanged**
  (attach `recheck` evidence + a `recheck` audit note; history is never silently overwritten).
- `confirmed_removed`/`awaiting_email`/`submitted` + listing found again → `reappeared`.
- `found` + still found / `not_found` + still not found → unchanged.

A `null` target commits with **zero targets**: evidence and an audit note are attached,
the current state is returned as-is, and nothing transitions.

### 5.2 Confirmation-evidence gate (`confirmed_removed`)

`confirmed_removed` is evidence-gated inside `Vault.updateBrokerState`: the vault
re-hashes the on-disk `after_submit` screenshot and requires
`file exists && sha256 unchanged && taken_at >= submitted_at`. Anything less throws
`MissingConfirmationEvidenceError` and **state does not advance** — a caller cannot
claim removal without local proof. Legacy NULL-hash evidence rows are never trusted.
Because `taken_at` is stamped when evidence attaches, `commitWithEvidence` attaches
screenshots **after** a successful transition (an invalid transition still attaches
them first, so screenshots are never lost).

---

## 6. `pause_for_human` Runner Contract

```typescript
interface PauseContext {
  reason:           'captcha' | 'identity_verification' | 'final_submit' | 'email_check';
  instruction:      string;        // from broker spec — shown verbatim in UI
  screenshotBefore: string;        // absolute local path, taken immediately before pause
}

type PauseResult = { action: 'continue' } | { action: 'abort' };

// Injected into runner at construction time (dependency injection)
type PauseForHuman = (ctx: PauseContext) => Promise<PauseResult>;
```

**Invariants:**
- Runner NEVER auto-clicks submit or solves a CAPTCHA.
- If `PauseResult.action === 'abort'`, state does NOT advance.
- In `packages/evals`: mock returns `{ action: 'continue' }` and records the call for assertion.
- In `apps/web`: opens a blocking modal; resolves only when user clicks Continue or Abort.
- **Navigation is commit-bounded.** Entry `page.goto` uses `waitUntil: 'commit'`
  followed by a bounded 5s `readyState` poll. Challenge pages that replace the
  document (DOMContentLoaded never fires) therefore fail within a bounded time
  instead of hanging the flow — steps each wait on their own selector timeout.

---

## 7. Pre-Flight Gate (Phase B)

Every live/assisted run passes `runPreFlight()` (`packages/core/src/preflight.ts`)
**before a browser is launched**. It fails loudly with an actionable code:

| Code | Meaning |
|---|---|
| `VAULT_LOCKED` | Vault attestation missing — web passes its real lock state (`vaultUnlocked`) |
| `PROFILE_MISSING` | No profile in the vault |
| `PROFILE_INCOMPLETE` | A field the executed flow interpolates is absent (e.g. `profile_url`) |
| `SPEC_INVALID` | `BrokerSpec.parse` failed or the spec references unknown template variables |

Error messages carry field **names** only — never profile values (zero-PII error rule).

---

## 8. Offline Eval Harness Design

### Structure
```
packages/evals/
  src/
    harness.ts        — spins up http-server over fixtures/; returns base URL
    mock-pause.ts     — PauseForHuman mock; records all calls
    broker.test.ts    — parameterized Vitest suite over all brokers/*.yaml
```

### What Each Eval Asserts
1. `BrokerSpec.parse(spec)` succeeds (schema valid).
2. `search_flow` executes against fixture HTML without throwing.
3. Every `pause_for_human` step in `opt_out_flow` fires the mock exactly once.
4. State machine reaches expected terminal state.
5. Zero occurrences of test PII strings in `console.*` output.

### Hard Gate
`packages/runner` pre-flight check runs `pnpm eval` and refuses to execute live if any test fails.
Full gate before any PR: `pnpm typecheck`, `pnpm test`, `pnpm eval`, `pnpm e2e` — all green.

---

## 9. Web App & E2E Runtime Contract

**`globalThis` singletons.** Next bundles each server-action module separately, so a
module-level `Map` or vault handle would fork per bundle. The vault handle
(`globalThis.__ghostledgerVault`) and the runner session Map
(`globalThis.__ghostledgerSessions`) therefore live on `globalThis`; tests reset them
via `resetVaultInstance()` / `resetSessions()`.

**`force-dynamic`.** Pages that read runtime vault state (`/`, `/setup`, and
`/api/export`) export `const dynamic = 'force-dynamic'`. A prerendered snapshot would
freeze the build-time (vault-absent → locked) view — `next build` never sees a vault.

**Environment variables (all optional, localhost only):**

| Var | Purpose |
|---|---|
| `GHOSTLEDGER_VAULT_PATH` | Vault directory override (tests use a temp dir; default `~/.ghostledger/`) |
| `GHOSTLEDGER_MOCK_BROKERS` | JSON `{brokerId: origin}` — rewrites runner navigation to the local mock so automated runs never touch live broker sites; a malformed value throws instead of silently falling back to live |
| `GHOSTLEDGER_HEADLESS` | `'1'` runs the Playwright automation headless (e2e); default is headed |
| `GHOSTLEDGER_CLOCK_OFFSET_MS` | Read-site clock offset (ms) honored only by `appClockNow()` — lets e2e age recheck deadlines without touching vault write timestamps |

**Export route.** `GET /api/export` streams the unencrypted ZIP bundle
(`manifest.json`, `ledger.json`, `profile.json`, `evidence/{uuid}.png`) with
`Cache-Control: no-store`, a random `{uuid}-export.zip` filename, and `423` while the
vault is locked. The UI shows an explicit "unencrypted" warning next to the download.

**E2E suite.** `pnpm e2e` (vitest + playwright library — no new runtime deps) boots a
real `next start` server against a temp vault and a local mock broker, drives the UI
through the full Phase B lifecycle plus the Phase C accountability flows (ledger JSON,
dossier PDF, statutory notice, due-for-recheck filter), and asserts zero PII in the
browser console and server stdout/stderr plus clean teardown. The mock counts its own
requests so the suite proves navigation never left the machine.

---

## 10. Phase C — Accountability, Drift Radar, Recheck Queue

### 10.1 Hash-chained audit ledger

- Every vault mutation (`transitionState`, recheck note) appends
  to `audit_log` through `Vault.logAudit()`, which chains `prev_hash` → `entry_hash`
  (see §2.2). Genesis is `"0" × 64`; chain order is insertion order (`rowid ASC`).
- Schema migration v3 → v4 backfills `prev_hash`/`entry_hash` on legacy rows
  idempotently (`backfillLedgerHashes()`), so an existing vault upgrades in place.
- `Vault.verifyLedgerChain()` returns the first broken row id (or `null` when the
  chain is intact) — tampering with any historical row invalidates every hash after it.
- `GET /api/ledger` serves `{ok, entries, firstBrokenId, tipHash}` with
  `Cache-Control: no-store` and `423` while locked. The dashboard badge shows the
  entry count and a broken-chain warning when verification fails.

### 10.2 Statutory legal notice + PDF dossier

- `buildStatutoryNotice()` (core) composes the user-facing notice: statute cite
  per spec `jurisdiction` (CCPA Cal. Civ. Code §§ 1798.105/1798.120, GDPR Art. 17,
  Singapore PDPA 2012 ss. 21 + 25), broker name, submission/recheck dates, and the
  reappeared-state warning. Rendered on `/broker/[id]` (`data-testid="statutory-notice"`).
- `buildDossier()` (core) + `packages/runner/src/pdf.ts` render the evidence
  dossier via Playwright `page.pdf()` (headless, `setContent` — no network).
  `GET /api/dossier?broker=<id>` streams `{uuid}-dossier.pdf`
  (`application/pdf`, `no-store`, `423` locked). Lazy chromium per request (~0.5s).

### 10.3 Broker Drift Radar (`pnpm drift`)

- Opt-in live canary: `vitest run --config vitest.drift.config.ts` collecting only
  `drift.cli.ts`. **Never a turbo gate** — not referenced by test/eval/e2e tasks.
- Probe: commit-bounded navigation (`gotoCommitBounded`) to each spec's search +
  opt-out URL, selector **presence only** — never fills, never submits, never loads
  a profile. 2s inter-request rate limit; headless; a challenge is a result, not
  something to solve. Zero PII: no profile data exists in the process.
- Classification (`drift-classify.ts`, 100% offline-tested), priority order:
  `unreachable > challenge_gated > selector_drifted > healthy`. Presence probes
  come from `selectorsFor(spec, phase)` — the flow's first `fill`/`click` selector
  (a landing page has no result cards, so `found_if` cannot be probed there).
- Output: `drift-report.json` (repo root, gitignored) + Markdown summary.

### 10.4 Recheck scheduling + read-site clock

- `computeRecheckDue(from, recheckDays)` / `isRecheckDue(record, now)` in
  `packages/core/src/recheck.ts` (pure time math).
- Every scan commit persists a fresh `recheck_due` (D5): `commitWithEvidence(..., recheckDue?)`
  threads it into `updateBrokerState`; a zero-transition recheck resets the clock via
  `Vault.resetRecheckClock(brokerId, due)` — schedule bookkeeping only, **never** touches `state`.
- Writes always use real `Date.now()`; the read site evaluates due-ness with
  `appClockNow()` (`apps/web/src/lib/clock.ts`), which honors
  `GHOSTLEDGER_CLOCK_OFFSET_MS` for tests only. The dashboard renders a
  `due-for-recheck` filter and per-row badge.

---

## 11. Locked Decisions

| Decision | Choice | Rationale |
|---|---|---|
| Vault encryption | SQLCipher (page-level) | Durability; partial writes still recoverable |
| Browser mode | Headed Playwright | Full transparency; user sees every action |
| Vault lock timeout | 15-minute inactivity | Balance usability and security |
| Dashboard RPC | Next.js Server Actions | Zero extra deps; localhost-only so HTTP boundary is acceptable |
| Key derivation | Argon2id m=65536,t=3,p=4 | Current OWASP best practice |
| Audit ledger | Hash-chained `audit_log` (v4) | Any historical edit breaks verification; genesis `"0"×64` |
| PDF dossier | Playwright `page.pdf()` (D1) | Zero new deps; offline `setContent` render |
| Drift canary | `vitest run --config vitest.drift.config.ts` (D3) | Shares test infra; excluded from gates by config, not convention |
| Drift report location | `drift-report.json` at repo root, gitignored (D4) | Ephemeral network output must never enter history |
| Recheck clock | Persisted `recheck_due` + `resetRecheckClock` (D5) | Zero-transition rechecks still reschedule without touching state |
| Read-site clock | `appClockNow()` + `GHOSTLEDGER_CLOCK_OFFSET_MS` (D6) | Tests age deadlines without faking vault write timestamps |
| Navigation helper | Shared `gotoCommitBounded` (D7) | One bounded-navigation implementation for runner + drift |
| Spec jurisdiction | Optional `jurisdiction` enum (D8) | Drives statutory-notice cites; all current specs `ccpa` |
| Ledger endpoint | `GET /api/ledger`, force-dynamic, no-store, 423 locked (D9) | Same lock/cache contract as export |
