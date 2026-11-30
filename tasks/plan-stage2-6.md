# Stage 2.6 — Custom Broker Lifecycle Polish & Opt-In Zero-PII Recheck Alerts

Status: **APPROVED** (plan gate passed in-session; both waves authorized).
Base: `2c473b4` on `main` (Stage 2.5). All 8 prior gates green (255/255 unit).

## Objective

1. **Wave A** — `updateCustomBroker` / `deleteCustomBroker` (hash-chained,
   name-only audit entries), `⌘K` integration for custom brokers, and an
   automated Playwright E2E covering Add → Dashboard + ⌘K → Edit → State
   transition + PDF Dossier → Delete.
2. **Wave B** — opt-in zero-PII recheck digest: the client pushes a bare
   integer `next_recheck_at` on `PUT /api/vault`; the server schedules a
   fixed-string email from `server/scheduler.ts` using `server/mailer.ts`.
   The server never parses `vault_envelope`.

## Zero-Knowledge Boundary (Wave B)

- SQLite migration v4 adds exactly three server-side columns on `users`:
  `recheck_alerts_enabled INTEGER NOT NULL DEFAULT 0`,
  `next_recheck_at INTEGER`, `last_digest_sent_at INTEGER`.
  **No broker IDs, no names, no counts, no profile data** ever cross into
  SQLite or the email.
- `next_recheck_at` is computed client-side (`nextRecheckAt(records)` =
  min `recheck_due` over recheck-eligible records) and crosses `PUT /api/vault`
  as an integer epoch (ms) or `null`. Validated: `null` or safe integer in
  `[0, 4_102_444_800_000]`, else 400.
- Email body/subject is exactly:
  `You have data-broker rechecks due in your GhostLedger vault` + optional
  `\n\nOpen GhostLedger: ${APP_URL}`. Recipient is the account's own
  (already server-side) email.
- Opt-out semantics: `recheckAlertsEnabled: false` clears **both** timestamp
  columns in the same UPDATE, so the scheduler WHERE clause can never match
  an opted-out user → zero sends.

## API diff

- `PUT /api/vault` gains optional `recheckAlertsEnabled?: boolean` and
  `nextRecheckAt?: number | null`. Effective flag = provided flag else current
  row value (from `req.authUser`); disabled → timestamps cleared; enabled →
  timestamp stored (omitted = unchanged). CSRF already enforced by `requireAuth`.
- `GET /api/recheck-alerts` (requireAuth) → `{ recheckAlertsEnabled }`.
- No vault `schema_version` bump; `ServerUserPayload` unchanged.

## Wave A semantics (edit / delete)

| | update | delete |
|---|---|---|
| guard | reject catalog ids (`BROKER_MAP`), reject unknown custom ids | same + confirmation text must equal the broker's exact name |
| validation | full re-run of `validateCustomBrokerInput` on merged values; duplicate `domain` check excluding self | — |
| effect | `id` stable (records/audit refs preserved), `domain` recomputed from URL, `records[id]` untouched (state + evidence survive) | definition **and** `records[id]` removed (evidence dies with it); other customs untouched |
| audit | `custom_broker_updated`, summary = name only, zero PII | `custom_broker_deleted`, summary = name only, zero PII |

Failed mutations never mutate the session. `AuditAction` union gains both
actions. Edit/Delete UI renders only when `spec.spec_status === 'custom'`
(BrokerDetailView, via two new App callbacks). Delete navigates back to
Dashboard.

## `⌘K`

`CommandLauncher.svelte` takes `specs: BrokerSpec[]` (replacing its direct
`BROKER_SPECS` import); App passes `effectiveSpecs`. Custom specs show
`Custom` in the meta line; existing `onOpenBroker` / `onLaunchFlow` already
resolve custom ids through the App `specIndex`.

## Scheduler

```ts
dispatchDueRecheckDigests({ store, mailer, now?, batchSize = 50, cooldownMs = 86_400_000 })
  → { sent, failed }
```

- SELECT due users WHERE `enabled = 1 AND next_recheck_at <= now AND
  (last_digest_sent_at IS NULL OR last_digest_sent_at <= now - cooldown)`
  ORDER BY `next_recheck_at` LIMIT batchSize (bounded).
- `last_digest_sent_at` marked per user immediately after each successful
  send (idempotent cooldown → the due timestamp triggers once per window);
  a failed send is not marked and retries next tick; per-user try/catch.
- Wired in `startServer()` after `createMailer`, **only when
  `mailer.kind !== 'null'`**, 15-minute `setInterval(...).unref()` —
  spawned-server tests (null transport) never tick.

## Failing-first tests

**Wave A** (`custom-brokers.test.ts`, `state-machine.test.ts`):
1. update happy path — fields change, id stable, record state + evidence
   preserved, chain verifies, summary name-only (`@`-free).
2. update rejections — catalog id / unknown id / duplicate domain / invalid
   URL, each with zero mutation.
3. delete happy path — definition + record gone, others untouched, chain verifies.
4. delete rejections — wrong confirmation / catalog id, zero mutation.
5. envelope round-trip of update + delete.
6. `nextRecheckAt` — min across eligible, mirrors `isRecheckDue` state filter,
   empty → null.
7. fetch-capture assertion that a vault sync body carries `nextRecheckAt`.

**Wave B** (`server/recheck-digest.test.ts` in-process with `createDatabase`
+ fake Mailer; additions to `server/vault-sync.test.ts` [spawned server] and
`server/migrations.test.ts`):
1. opt-out sends nothing.
2. due timestamp sends once; immediate re-run → 0 (cooldown); future → 0.
3. zero PII — exact subject, fixed body + optional APP_URL only.
4. batch bound: 60 due, batchSize 50 → 50 sent.
5. store: disabling clears both timestamps.
6. `PUT /api/vault` stores timestamp only when enabled; invalid → 400;
   `GET /api/recheck-alerts` round-trip.
7. migration v4: columns + defaults on a seeded v1 user.

## Gates (9)

1. `npm test` (255 → ~270, recorded at run)
2. `npm run lint`
3. `npm run build`
4. `npm run security:scan`
5. `npm run eval:extension` (35 checks / 30 flows)
6. `npx tsx tasks/e2e-stage1.ts` (9/9)
7. `npx tsx tasks/e2e-stage2-extension.ts` (7/7)
8. `npx tsx tasks/smoke-stage1.ts` (7/7)
9. `npx tsx tasks/e2e-stage2-6-custom.ts` (new)

Plus: `.data/ghostledger.db` untouched, zero temp files under `/tmp/opencode`,
single clean commit on `main`, **zero new runtime dependencies**.

## Deferred (non-goals)

Digest content customization, per-broker relay aliases (tasks/Plan.md Phase 6),
retry/backoff beyond per-user isolation, index on `recheck_alerts_enabled`,
edit/delete UI for catalog brokers, CommandLauncher shortcuts for custom edit.

## Risks

- Playwright download-catch is a new pattern for this repo's E2E scripts.
- `findUserById` column list must be verified (`*` vs explicit) before
  extending `DbUserRow`.
- E2E state-transition mechanism mirrors smoke-stage1 step 6 (manual scan
  flow, route-intercepted portal); exact selectors confirmed at execution.
