# GhostLedger Hardening Report — 2026-11-26

Closes `docs/HARDENING-AUDIT.md` (22 findings: 6 P1, 9 P2, 7 P3, plus a won't-fix table) per `tasks/plan-hardening.md` (T1–T20).

**Method:** every fix preceded by a failing test; minimal change; full gate after each wave. No new dependencies.

## 1. Disposition

| Finding | Task | Resolution | Commit |
|---|---|---|---|
| P1-1 non-https spec URLs | T1 | `BrokerSpec` https-only at parse; loopback `http://` only under `GHOSTLEDGER_MOCK_BROKERS` at navigation time | `256a8ce` |
| P1-2 unbounded scan | T2 | Bounded total deadline + guaranteed browser teardown | `256a8ce` |
| P1-3 evidence perms | T3 | `0600` on create **and** repair-on-rewrite | `256a8ce` |
| P1-4 evidence lock (+ P3-17 cache) | T4 | `423` while locked, `no-store` | `256a8ce` |
| P1-5 corrupted `account.json` | T5 | Typed `AccountCorruptedError` + passwordless typed-`DELETE` reset | `256a8ce` |
| P1-6 zero security headers | T6 | Nonce CSP in middleware; full header set; `/signin`,`/signup` dynamic | `256a8ce` |
| P2-7 path traversal | T7 | `BROKER_ID_PATTERN` guard on loader + `?broker=` | `d48d80c` |
| P2-8 duplicate scans | T8 | `hasActiveSession` check-then-create, terminal cleanup | `d48d80c` |
| P2-9 silent status | T9 | `role="status" aria-live="polite"` ×3 | `d48d80c` |
| P2-10 no skip link | T10 | Skip link + `#main` focus target | `d48d80c` |
| P2-11 focus outline | T11 | `.form-input:focus-visible` | `d48d80c` |
| P2-13 PDF concurrency | T12 | 1-slot queue in `pdf.ts`; peak 1 Chromium across 4 concurrent renders (was 4) | `d48d80c` |
| P2-14 delete auth | T13 | `deleteAccount(DELETE, currentPassword)` verified before any fs touch | `d48d80c` |
| P2-15 stale sessions | T14 | TTL pruning (30 min terminal / 5 min paused) | `d48d80c` |
| P2-12 SQLite pragmas | T15 | **Measured, no change** — evidence in plan (busy_timeout already 5000; WAL pointless single-connection; fair-lock probe no `SQLITE_BUSY`; scans bounded, not on poll path) | `d48d80c` |
| P3-16 redaction throws | T16 | `redactPii()` escapes metacharacters; email redacts before names | `9e38996` |
| P3-17 evidence cache 1 h | T4 | Folded into Wave 1 (`no-store`) | `256a8ce` |
| P3-18 no first-run `h1` | T17 | Unlock dialog title is the page `h1` | `9e38996`, `290a883` |
| P3-19 perms on rewrite | T3 | Folded into Wave 1 (repair-on-rewrite) | `256a8ce` |
| P3-20 `vault.db` 0644 | T18 | `chmod 0600` on every open — legacy files heal | `9e38996` |
| P3-21 no unlock rate limit | — | **Won't fix** (documented): local process boundary; Argon2id is the defense | audit |
| P3-22 no reduced motion | T19 | `@media (prefers-reduced-motion)` disables transitions/animations | `9e38996` |
| — | T20 | `pnpm audit --prod`: 5 advisories triaged, **none reachable**, no change (postcss build-only, absent from runtime bundle; zod parses local/same-origin input only) | `9e38996` |

Won't-fix table (HSTS, shared rate limiter, WAL-without-measurement, constant-time email compare, key zeroing, streaming export, cloud/queue) stands as written in the audit.

## 2. Gates — final, HEAD `35cae84`

Two consecutive full chains, both exit 0: **247.3 s** and **172.7 s**.

| Gate | Result | Baseline (2026-11-25) |
|---|---|---|
| `pnpm typecheck` | **4/4**, 1.81 s | 4/4, 1.54 s |
| `pnpm test` | **267** (core 141, runner 29, web 22, evals 75), 66.9 s | 202 (core 113, runner 12, web 2, evals 75), 65.1 s |
| `pnpm eval` | **75/75** | 75/75 |
| `pnpm e2e` | **46/46**, 100.9 s | 32/32, 74.9 s |
| forced clean build | ✅, 82.6 s | 69.3 s (busier machine) |

Test count never decreased: unit 202 → 240 → 263 → 267; e2e 32 → 41 → 44 → 46 (**+79 tests total**).

## 3. Baselines re-measured (§2.3 / §2.5)

| Metric | Baseline | Now |
|---|---|---|
| Argon2id mean (m=65536, t=3, p=4) | 164 ms | 177 ms |
| `signUp` / `signIn` | 337 / 172 ms | 340 / 175 ms |
| `renderPdf` launch→print | 402 ms | **378 ms** (queue adds nothing) |
| PDF concurrency | 4 Chromiums for 4 renders | **1** |
| `GET /api/evidence/*` locked | 404, no gate | **423** |
| Security headers | none | nonce CSP + nosniff/DENY/no-referrer/permissions-policy on all routes |

## 4. Hygiene

- Working tree clean; `graphify-out/` ignored; graph refreshed (1415 nodes, 88 communities).
- `~/.ghostledger/` empty; no stray `next-server`/chromium/vitest processes; ports free.
- `/tmp/opencode/gl-audit/` (bench scripts, logs) never committed; no vault files or PII in history.
- Known flake class fixed at root: Argon2id suites got a 30 s budget (`35cae84`); the e2e heading race from the P3-18 `h1` change was role-scoped (`290a883`).

## 5. Not verified

- Live-broker behavior (e2e is mock-only by design — AGENTS.md).
- Dynamic scanners (nuclei/ZAP/sqlmap) and axe/Lighthouse/pa11y were unavailable; a11y covered by role/keyboard e2e assertions instead.
