# AGENTS.md — GhostLedger Agent Rules

> These rules are enforced by code gates and must never be overridden.

---

## Privacy Rules (NEVER violate)

- **Zero PII in any log statement.** Replace all profile field access with `[REDACTED]` before any `console.*` call.
- **Zero PII in filenames.** Evidence files use `{uuid}-{kind}.png` only. Never use names, addresses, or phone numbers in paths.
- **Zero PII in git history.** Never commit `vault.db`, any file from `~/.ghostledger/`, or any fixture HTML that contains real personal data.
- **Zero PII in error reports.** `Error.message` must not contain profile field values. Sanitize before throwing.

## Safety Rules (NEVER violate)

- **Never auto-click a submit button.** Call `pause_for_human` first; await its result; only proceed if result is `'continue'`.
- **Never solve or bypass a CAPTCHA.** If a CAPTCHA is detected, call `pause_for_human` with `reason: 'captcha'` and stop automation.
- **`pause_for_human` must be awaited.** Never fire-and-forget. If the return value is `abort`, the state must NOT advance.
- **State transitions are explicit functions.** Never update `broker_records.state` directly with SQL. Use `transitionState()` from `packages/core`.

## Code Rules

- Functions max **40 lines**. If longer, decompose into named helpers.
- All Zod schemas use `.parse()` — never `.safeParse()` without handling the error branch explicitly.
- All errors propagate up unless caught with a **user-visible consequence** (not a silent swallow).
- **No `any` types. No `@ts-ignore`.** TypeScript `strict: true` on all packages.
- **Singletons live on `globalThis`.** The vault handle (`__ghostledgerVault`) and the runner session Map (`__ghostledgerSessions`) must never move to module scope — Next bundles each server-action module separately and would silently fork them.
- **Pages reading runtime vault state export `dynamic = 'force-dynamic'`.** A prerendered page freezes the build-time (vault-absent → locked) view.
- **Navigation is commit-bounded:** `page.goto(..., { waitUntil: 'commit' })` followed by a bounded 5s `readyState` poll. Stalled challenge pages must fail within a bounded time, never hang the flow.
- Run `pnpm typecheck`, `pnpm test`, `pnpm eval`, and `pnpm e2e` before any PR. All must be green.

## State & Evidence Rules (Phase B)

- **Rechecks go through `resolveScanTarget()`.** Never overwrite history: a `null` target commits evidence + an audit note with **zero transitions**.
- **`confirmed_removed` requires on-disk proof.** The vault's evidence gate must pass (`MissingConfirmationEvidenceError` ⇒ state does not advance, user sees why).
- **`commitWithEvidence` attaches evidence AFTER a successful transition** (`taken_at >= submitted_at`); on an invalid transition it attaches first, so screenshots are never lost.
- **Export is unencrypted and `no-store`.** `GET /api/export` must send `Cache-Control: no-store`, and the UI must warn that the downloaded ZIP is unencrypted.
- **Wipe verifies the passphrase first.** A wrong passphrase must delete nothing — `VaultAuthError` before any file is touched.

## Accountability Rules (Phase C)

- **Audit rows only via `logAudit()`.** Every `audit_log` insert goes through the vault's hash-chaining writer — never raw SQL — so `prev_hash`/`entry_hash` stay consistent and `verifyLedgerChain()` never reports a false break.
- **`appClockNow()` for reads, `Date.now()` for writes.** Due-for-recheck and notice deadlines evaluate with the read-site clock (`apps/web/src/lib/clock.ts`); vault write timestamps (including `recheck_due`) always use the real clock.
- **Drift canary is opt-in and passive.** `pnpm drift` never fills, never submits, never loads a profile, never solves a challenge, and is **never** a turbo gate. It writes `drift-report.json` (gitignored) only.
- **Dossier downloads are unencrypted-by-design only where stated; always `no-store`.** `GET /api/dossier` and `GET /api/ledger` send `Cache-Control: no-store`, use `{uuid}-*.pdf`/JSON filenames with no PII, and return `423` while locked.
- **Statute-notice templates are pure functions.** `buildStatutoryNotice()` does no I/O and no network — cites come from the spec's `jurisdiction`, dates from the record.

## Test Rules

- Offline fixture tests must pass **before** writing any live-network code.
- Never mock a passing test. If a step cannot be tested offline, write a fixture for it.
- Tests assert **zero PII in logs** (wrap `console.*` in harness and assert against test PII strings).
- Test coverage must not regress. No deleting tests to fix a failing run.
- **E2E never touches live brokers.** When `GHOSTLEDGER_MOCK_BROKERS` is set, every runner navigation must resolve to the local mock (assert mock traffic); automation runs headless via `GHOSTLEDGER_HEADLESS=1`.
- **`pnpm e2e` is a gate:** the Phase B lifecycle suite must be green (temp vault, zero PII in browser console + server logs, clean teardown).

## Dependency Rules

- No new runtime dependency without a written rationale in the PR description.
- Preferred deps: `zod`, `better-sqlite3`, `@journeyapps/sqlcipher`, `argon2`, `playwright`, `vitest`, `next`, `yaml`.
- Never add analytics, crash-reporting, or telemetry packages.

## Broker Spec Rules

- Every broker YAML must pass `BrokerSpec.parse()` before it can be used by the runner.
- Every `pause_for_human` step in a spec must have a non-empty `instruction` shown to the user.
- Broker specs are public and must contain **zero PII** — only selectors, URLs, and flow logic.
