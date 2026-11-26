# Plan — GhostLedger Hardening (red-test → minimal fix → green)

> **Gate:** nothing below executes until the ranked findings in `docs/HARDENING-AUDIT.md`
> are approved. Each task is scoped to the smallest diff that makes its failing test green.
> Baseline for comparison: `typecheck 4/4 · test 202 · e2e 32/32 · build 69.31 s · First Load JS 103 kB`.

## Rules for every task
1. Write the failing test first; paste the red output in the PR/task log.
2. Smallest fix that turns it green — no new dependencies (AGENTS.md preferred list only), no abstractions.
3. Re-run `pnpm typecheck && pnpm test && pnpm eval && pnpm e2e` — all green, test count never decreases.
4. For perf items: re-measure the same way as the baseline; keep only beats-noise changes.

---

## Wave 1 — P1 (approve these first)

### T1 · `BrokerSpec` scheme allowlist  ← finding P1-1
- **Red test:** `packages/core/src/__tests__/broker-spec.test.ts` — `url_base`/`opt_out_url` must accept `https://` only; reject `file://`, `javascript:`, `data:`, `http://127.0.0.1`, `http://169.254.169.254`.
- **Fix:** superRefine on `BrokerSpec` (`packages/core/src/schemas/broker-spec.ts:55-72`) requiring `new URL(v).protocol === 'https:'`, with a documented escape only when `GHOSTLEDGER_MOCK_BROKERS` is set (mock origins are `http://localhost:<port>` — decide: allow `http:` **only** for loopback when the env var is present, or keep specs `https:` and rewrite before parse; recommended: allow `http:` for `localhost`/`127.0.0.1` **iff** `GHOSTLEDGER_MOCK_BROKERS` is set, enforced at runner construction, not in the spec file).
- **Risk:** none for the 10 shipped specs (all `https://`, verified by `broker-spec.test.ts`).

### T2 · Bounded total scan timeout + guaranteed browser teardown  ← finding P1-2
- **Red test:** runner test with a `pause_for_human` that never resolves ⇒ flow rejects within N s (propose **120 s** overall deadline, plus **5 min** hard cap for paused-for-human with a UI countdown), and `browser.close()` has run (assert no live Chromium child).
- **Fix:** wrap `runFlow` body in `Promise.race` with an overall deadline (`packages/runner/src/runner.ts`), resolve a paused session with an `abort` result on deadline, and keep the existing `finally { context.close(); browser.close() }` (`runner.ts:148-151`). Add `process.on('SIGTERM'|'SIGINT')` in the web layer to close open sessions.
- **Also:** surface "timed out" on the session (`apps/web/src/actions/scan.ts:97-134` catch path) so the UI stops polling.

### T3 · Plaintext evidence file permissions  ← finding P1-3
- **Red test:** after vault init + screenshot capture, `mode & 0o077 === 0` for `<vaultDir>`, `screenshots/`, and the `.png`.
- **Fix:** `fs.mkdirSync(..., { recursive: true, mode: 0o700 })` at `packages/core/src/vault.ts:74` and `packages/runner/src/screenshot.ts:22`; `chmod 0o600` the PNG after `page.screenshot` (`screenshot.ts:34`); `fs.chmodSync(accountPath, 0o600)` after both writes (`account.ts:195`, `:285` — fixes P3-19); `mode: 0o600` for `vault.meta.json` (`vault.ts:156`).

### T4 · Lock gate + `no-store` on `/api/evidence/[filename]`  ← findings P1-4, P3-17
- **Red test:** locked vault ⇒ `423`; unlocked ⇒ `200` with `Cache-Control: no-store`.
- **Fix:** mirror `api/export/route.ts:11-13` in `api/evidence/[filename]/route.ts` (4 lines), replace `private, max-age=3600` with `no-store`.

### T5 · Corrupted `account.json` recovery  ← finding P1-5
- **Decision needed from you:** (a) surface a distinct "Local account file is damaged" error on the sign-in/unlock screen **plus** make Delete Local Account reachable without unlock, or (b) auto-quarantine a malformed file to `account.json.corrupt` and let first-run Setup recreate the account (vault files stay untouched, still need the old master key — so (a) is the only path that actually recovers data).
- **Red test:** write garbage `account.json` ⇒ `signIn`/`recover`/`verifyPassword` throw a typed `AccountCorruptedError` (not `AccountAuthError`), and the UI offers the delete/reset path; nothing is silently treated as "no account".

### T6 · Security headers  ← finding P1-6
- **Red test:** e2e asserts on `GET /` and `GET /api/ledger`: `content-security-policy: default-src 'self'; script-src 'self'; style-src 'self' 'unsafe-inline'; img-src 'self' data:; object-src 'none'; base-uri 'self'; frame-ancestors 'none'`, `x-content-type-options: nosniff`, `x-frame-options: DENY`, `referrer-policy: no-referrer`, `permissions-policy: camera=(), microphone=(), geolocation=()`, and **absence** of `x-powered-by`.
- **Fix:** `headers()` in `apps/web/next.config.ts` (one block). Note: Next injects inline styles ⇒ `style-src 'unsafe-inline'` is required unless you also adopt styled-jsx nonces — documented deviation, not a hole.
- **Verify:** run the full e2e suite after adding — CSP can break inline handlers (the e2e suite is the regression net).

---

## Wave 2 — P2 (approve separately)

| Task | Finding | Red test → fix |
|---|---|---|
| **T7** | P2-7 | `loadBrokerSpec('../..')` ⇒ `null`; apply `BrokerSpec.id` regex (`broker-spec.ts:56`) to `?broker=` in `api/dossier/route.ts:21` before the lookup. 3-line fix. |
| **T8** | P2-8 | Two `startBrokerScan(sameId)` ⇒ second returns `"Scan already running"`; `sessions.delete(id)` on terminal status in `settleScan`/`runScanFlow`/`runOptOutFlow`; optional server-side per-broker `Set` guard in `scan.ts`. |
| **T9** | P2-9 | Status div gets `role="status" aria-live="polite"` (`BrokerTable.tsx:222`, `OptOutRunner`, `ProfileForm`); e2e asserts the region exists and updates. |
| **T10** | P2-10 | Skip link as first tabbable in `layout.tsx` (`<a href="#main" class="skip-link">`) + `id="main"` on `<main>`; e2e asserts first Tab lands on it. |
| **T11** | P2-11 | `.form-input:focus-visible { outline: 2px solid var(--accent-soft); outline-offset: 2px }` in `globals.css:171` (keep the border change). |
| **T12** | P2-13 | One shared `renderPdf` browser (module-level singleton with refcount) **or** a 1-slot queue in `packages/runner/src/pdf.ts`; perf test: 4 concurrent dossiers ⇒ ≤1 Chromium. Re-measure latency vs 402 ms baseline. |
| **T13** | P2-14 | **Decision needed:** require password (or at least the unlock session) for `deleteAccount`, or document "typed DELETE while unlocked" as the designed bar in `SPEC-teardown.md`. Pick one, then test the chosen rule. |
| **T14** | P2-15 | Session TTL (e.g. 30 min terminal, 5 min paused-without-UI) + prune in `getSessionStatus`; covered by T8's test. |
| **T15** | P2-12 | **Measure first:** `EXPLAIN QUERY PLAN` for `vault.ts:686`, `:775`, and the `recheck_due` filter; add `journal_mode=WAL` + `busy_timeout=5000` + indexes **only** if a plan shows a scan you care about or a `SQLITE_BUSY` appears. Otherwise log "measured, no change" and stop. → **Result: measured, no change** (evidence below). |

**T15 evidence** (`/tmp/opencode/gl-audit/explain.mjs`, `busy-fair.mjs`, schema extracted verbatim from `vault.ts`):

- `EXPLAIN QUERY PLAN` — evidence-by-record: `SCAN evidence | USE TEMP B-TREE FOR ORDER BY`, 0.17 ms at 500 rows (bounded: brokers × evidence files); `audit_log` recent-first: `SCAN | TEMP B-TREE`, 1.06 ms @500, 16.7 ms @10k, 230 ms @100k — read only by the ledger badge on mount/unlock/settle, **not** the 600 ms scan poll; `broker_records` full scan 0.025 ms @10 rows; `WHERE broker_id=?` already uses the `UNIQUE` autoindex.
- `recheck_due` has **no SQL predicate** — it is filtered in JS (`isRecheckDue`) over the 10-row `broker_records` table. Nothing to index.
- `SQLITE_BUSY`: unfair probe (lock held > `busy_timeout`) fails as designed; fair probe (500 ms transient lock) → second writer waited 181 ms and committed, no error. App is single-connection per process (vault `globalThis` singleton; e2e `singleFork`, one temp vault per file), so cross-process contention does not occur.
- `busy_timeout` already reports **5000** on a fresh connection (library default); `journal_mode=delete` — WAL would only help a second concurrent reader, which does not exist here.

---

## Wave 3 — P3 (batch, optional)

- **T16** P3-16: escape regex metacharacters in `runner.ts:134-137` (`name_first.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')`); red test with `name_first: 'O(Jr)'`.
- **T17** P3-18: give first-run `/` a real `<h1>` (or render `LockedScreen` instead of the dialog when `!vaultStatus.exists`).
- **T18** P3-20: `mode: 0o600` for `vault.db` creation if reachable; otherwise document as encrypted-content-OK.
- **T19** P3-22: `@media (prefers-reduced-motion: reduce) { * { transition: none } }` — one line.
- **T20** hygiene: `pnpm audit --prod` triage (reachability-based, no `--force`), recorded in the PR. → **Result: 5 advisories triaged, none reachable, no change** (evidence below).

**T20 triage** (`pnpm audit --prod`, 2026-11-26: 2 moderate | 3 high):

| Advisory | Path | Reachability verdict |
|---|---|---|
| postcss ×4 (2 high, 2 moderate: sourceMappingURL file read, `</style>` XSS) | `next@15.5.29 > postcss@8.4.31` | **Not reachable.** Build-time only, processing repo-authored CSS; `grep -rl postcss .next/server .next/static` → zero files, so it never ships in the runtime bundle. Fix would be a `pnpm.overrides` pin of a framework build dep — risk without benefit. |
| zod `<4.6.6` (high: memory exhaustion on oversized constrained collections) | `zod@3.25.76` (direct) | **Not reachable by an untrusted party.** No API route reads a request body at all; zod parses only local vault files, repo `brokers/*.spec.yaml`, and same-origin server actions (Next Origin-check, vault must be unlocked). A local process wanting memory exhaustion has cheaper means. Fix = zod v3→v4 major migration — disproportionate. |

---

## Won't-fix (recorded so nobody re-proposes them)
HSTS · shared/Redis rate limiter · CORS middleware · WAL+indexes without a measured plan · constant-time email compare · in-memory key zeroing · streaming export · any cloud/queue dependency.

---

## Execution order & gates

```
Wave 1: T1 → T2 → T3 → T4 → T5 → T6   (each: red test → fix → green; full gate after each)
Wave 2: T7 → T8 → T9 → T10 → T11 → T12 → T13 → T14 → T15
Wave 3: T16–T20 (single batch)
Final:  typecheck · test · eval · e2e · clean build + re-measure §2 baselines → commit
```

**Open decisions blocking start:** T5(a vs b), T13 (delete-auth bar), T1 mock-loopback policy.
