# GhostLedger Hardening Audit — Security, Performance, A11y & Reliability

> **Status: READ-ONLY AUDIT — awaiting approval.** No file under `packages/`, `apps/`,
> `brokers/` was modified. The only writes made were this document, `tasks/plan-hardening.md`,
> and throwaway measurements under `/tmp/opencode/gl-audit/`.
>
> **Commit audited:** `7583a02` (clean `main`) · **Date:** 2026-11-25 · **Auditor method:** Karpathy discipline — every finding below cites `file:line`, a measured number, or a reproducible command.

---

## 1. Installed Skills / Tools — Honest Inventory

### 1.1 Skills that ARE installed (and what I loaded)

| Skill | Source | Loaded for this audit? |
|---|---|---|
| `security-and-hardening` | `addyosmani/agent-skills` (via `skills-lock.json`) | ✅ **loaded** |
| `performance-optimization` | `addyosmani/agent-skills` | ✅ **loaded** |
| `test-driven-development`, `code-review-and-quality`, `debugging-and-error-recovery`, `doubt-driven-development`, `karpathy-guidelines`, `planning-and-task-breakdown`, `observability-and-instrumentation`, `browser-testing-with-devtools` | `addyosmani/agent-skills` | ⬜ available, not loaded (not needed for a read-only audit) |
| `impeccable`, `apple-design`, `ui-ux-pro-max`, `frontend-ui-engineering`, `mobile-native` | design/a11y set in `~/.config/opencode/skills` | ⬜ available, not loaded (manual DOM/keyboard walkthrough used instead) |
| `playwright-cli` | installed | ⬜ available; Playwright used directly via `node` scripts |

`skills-lock.json` records **25 skills, all from `addyosmani/agent-skills`** (the "agentskills" bundle). 71 skills are registered overall in `~/.config/opencode/skills`.

### 1.2 What is NOT installed (reported honestly, never faked)

| Requested | Status |
|---|---|
| **"Agency Agents" skill pack** | ❌ **ABSENT** — no directory, lock entry, or MCP server matching `agency` anywhere in `~/.agents`, `~/.claude`, `~/.config/opencode`, `~/.graft`, `skills-lock.json`, `.agents/.skill-lock.json`. |
| **Cloudflare skills / Cloudflare Web Security Standards skill** | ❌ **ABSENT** — zero matches for `cloudflare` in any skill dir or lock file. The only "Cloudflare" text in the repo is the Whitepages Turnstile note in `brokers/whitepages/spec.yaml:1-4`. The header hardening below was applied from OWASP/Next.js knowledge, **not** from a Cloudflare skill. |
| **`axe-core` / `@axe-core/playwright`, Lighthouse, pa11y** | ❌ **ABSENT** (`node_modules/.pnpm` has no axe/lighthouse entry) — a11y findings come from scripted keyboard/DOM inspection, not an automated scanner. |
| **Network pentest tooling** (nuclei, ZAP, sqlmap, nmap) | ❌ **ABSENT** — and unnecessary: GhostLedger is `localhost`, zero-egress; attack surface is local routes + spec files. |
| **MCP servers** | Only `graft` (`.mcp.json`). No Cloudflare/security MCP. |

---

## 2. Baseline Metrics (measured, this machine, 2026-11-25)

### 2.1 Gates & timings

| Gate | Result | Wall time | Notes |
|---|---|---|---|
| `pnpm typecheck` | **4/4 pass** | 1.54 s | turbo (warm) |
| `pnpm test` | **202 pass** (core 113, evals 75, runner 12, web 2) | **65.05 s** | cold-ish turbo run |
| `pnpm e2e` | **32/32 pass** | **74.85 s** (vitest `Duration 70.92 s`) | includes 16.3 s stalled-challenge test |
| `pnpm build` (clean `.next`) | ✅ | **69.31 s** (compile 18.1 s) | first build after `rm -rf apps/web/.next` |
| `pnpm build` (warm turbo) | ✅ | 1.56 s | cache replay — **not** a real build number |

### 2.2 Bundle size per route (`next build`, First Load JS)

| Route | Size | First Load JS |
|---|---|---|
| `/` | 5.29 kB | 112 kB |
| `/broker/[id]` | 3.76 kB | 110 kB |
| `/profile` | 2.58 kB | 110 kB |
| `/signup` (static) | 2.5 kB | 109 kB |
| `/evidence/[id]` | 1.84 kB | 108 kB |
| `/signin` (static) | 1.76 kB | 108 kB |
| `/setup` | 157 B | 108 kB |
| `/api/*` (4 routes) | 130 B | 103 kB |
| shared | — | **103 kB** (chunks 46.4 + 54.4 + 1.92 kB) |

**Verdict:** 103–112 kB First Load JS on a local-only app is healthy. **No bundle bottleneck found — no action.**

### 2.3 Crypto / vault / PDF latency (script: `/tmp/opencode/gl-audit/bench.mjs`)

| Operation | Measurement |
|---|---|
| Argon2id `m=65536, t=3, p=4` (5 runs) | 184 / 177 / 154 / 156 / 150 ms → **mean 164 ms** |
| `LocalAccountStore.signUp` (2 key wraps) | **337 ms** |
| `signIn` correct password | **172 ms** |
| `signIn` wrong password | **174 ms** (timing parity ✓ — no timing oracle) |
| Legacy `vault.unlock(passphrase)` (Argon2id + SQLCipher open) | **181 ms** |
| `vault.unlockWithMasterKey` (no derivation) | **5 ms** |
| Dossier model + HTML | **7 ms** |
| `renderPdf` (launch Chromium → print → close) | **402 ms**, 24,882 B PDF, RSS 141 MB, **Δ +2 MB** per call |

**Verdict:** Argon2id at 164 ms is in the OWASP-recommended band (64 MiB, t=3) and cheap enough for the local UX; PDF at 402 ms is acceptable but **spawns a fresh Chromium per request with no concurrency cap** (finding P2-13).

### 2.4 SQLite pragmas (empirically probed, `better-sqlite3-multiple-ciphers@13.2.0`)

```
foreign_keys  = 1        ✅ ON (library default — verified: FK insert rejected, cascade works)
busy_timeout  = 5000     ✅ inherited default (NOT set explicitly by GhostLedger)
journal_mode  = delete   ⚠️ rollback journal, NOT WAL (file DBs)
synchronous   = 2 (FULL) ✅ safe, slower — fine for local
```

GhostLedger sets **only** `cipher = sqlcipher` and `key` (`packages/core/src/vault.ts:167-168`). No `PRAGMA journal_mode`, `busy_timeout`, or `foreign_keys` is ever written (grep over `packages/`, `apps/` returns only the cipher/key lines).

### 2.5 Live HTTP headers (production `next start`, measured with `curl`)

```
GET /                    200  Cache-Control: private, no-cache, no-store, max-age=0, must-revalidate
                         X-Powered-By: Next.js
                         (no CSP, no X-Content-Type-Options, no X-Frame-Options,
                          no Referrer-Policy, no Permissions-Policy)
GET /profile             200  same as above
GET /api/ledger          423  cache-control: no-store           ✅
GET /api/export          423  (locked)                           ✅
GET /api/dossier?broker=… 423  (locked)                          ✅
GET /api/evidence/<uuid>-before_scan.png  404   ← NOT 423: no lock gate (P1-4)
GET /api/evidence/not-a-uuid.png          400   (regex rejects ✓, but no Cache-Control)
POST / (Server Action, forged Origin)     500   ← Next 15.5.29 built-in Origin check active
                                                 (dist/server/app-render/action-handler.js:405
                                                  "This is to prevent CSRF attacks")
```

---

## 3. Ranked Findings

**P0 Critical: none found.** GhostLedger is `localhost`-bound with no listening network surface beyond loopback, no remote auth boundary, and Next's built-in Server-Action Origin check is present (measured above). Stating "no P0" is the honest result; inflating severity would be noise.

### P1 — High (Security / Reliability)

| # | Finding | Evidence (file:line / measurement) | Exploit or failure scenario | Failing-first test to write |
|---|---|---|---|---|
| **P1-1** | **`BrokerSpec` accepts non-`https` URLs** — `z.string().url()` passes `file://`, `javascript:`, `data:`, `http://127.0.0.1`, `http://169.254.169.254` | `packages/core/src/schemas/broker-spec.ts:61` and `:63`. **Measured:** parse ACCEPTED all five hostile URLs (script output in §5.1). No protocol/host check exists anywhere (`grep -rn "https:\|protocol\|169.254" packages/core/src packages/runner/src apps/web/src` → 0 hits). Runner then navigates: `packages/runner/src/runner.ts:66-83` → `page.goto(targetUrl)` and screenshots the result (`packages/runner/src/screenshot.ts:34`). | A tampered/typosquatted `brokers/<id>/spec.yaml` with `url_base: file:///home/<user>/.ssh/id_rsa` makes Chromium render the local file, screenshot it into `screenshots/`, and surface it as evidence in the UI and `/api/export` ZIP. Same for SSRF-style `http://127.0.0.1:3000/api/export`. | `packages/core/src/__tests__/broker-spec.test.ts`: `rejects file://, javascript:, data:, and http:// (non-https) url_base outside GHOSTLEDGER_MOCK_BROKERS` → currently **RED**. |
| **P1-2** | **No bounded total scan timeout → orphan Chromium (the 300 s hang)** | `packages/runner/src/step-executor.ts:74` (`await options.pauseForHuman(ctx)` — no deadline); `apps/web/src/actions/scan.ts:92` and `apps/web/src/actions/optout.ts:51` (`void runFlow…` — fire-and-forget); `grep -rn "setTimeout\|AbortSignal\|deadline" apps/web/src/actions` → **0 hits**; `grep -rn "process.on\|SIGTERM\|SIGINT"` over `apps/web/src`, `packages/runner/src`, `packages/core/src` → **0 hits**. Per-step timeouts exist (`step-executor.ts:92`, `navigation.ts` 30 s + 5 s) but nothing bounds the whole flow, and `pause_for_human` in a **search** flow waits forever: `brokers/whitepages/spec.yaml:36-46` puts a `pause_for_human(captcha)` inside `search_flow`. | Production smoke test: whitepages scan pauses on the Turnstile step, human never continues (or tab closed) → session stays `paused`, Chromium stays alive indefinitely (>3+ min observed). Server restart/SIGKILL leaves the browser process orphaned (no signal handler). | New runner test: spec whose `pause_for_human` never resolves must abort within N seconds **and** `browser.close()` must have run (assert no Chromium child process remains). |
| **P1-3** | **Plaintext evidence screenshots are world-readable** (only `account.json` is `0600`) | `packages/core/src/vault.ts:74` (`mkdirSync` default `0755`), `packages/runner/src/screenshot.ts:22` (`mkdirSync` default), `screenshot.ts:34` (`page.screenshot` default `0644`); `grep -rn "chmod\|umask\|0o6" packages apps` → **only** `packages/core/src/account.ts:195` and `:285` (`mode: 0600`). Measured `umask` = `0022`. | On a multi-user machine, any other local account reads `~/.ghostledger/screenshots/*.png` — names, addresses, broker listings in cleartext — while `vault.db` stays encrypted. Directory `0755` also lets others traverse/list. | Core test: after `captureScreenshot` + `Vault` init, `stat(screenshotsDir).mode & 0o077 === 0` and `stat(png).mode & 0o077 === 0` → currently **RED**. |
| **P1-4** | **`/api/evidence/[filename]` ignores the vault lock** (every other sensitive route returns `423`) and caches PII for 1 h | `apps/web/src/app/api/evidence/[filename]/route.ts:6-31` — no `getVault()` / `isLocked()` call; contrast `api/export/route.ts:11-13`, `api/dossier/route.ts:15-20`, `api/ledger/route.ts:9-14`. **Measured:** well-formed UUID returns `404` while locked (not `423`). `route.ts:28` sends `Cache-Control: private, max-age=3600`. | While the vault is locked (the app's "protected" state), screenshot PII is still served to any same-origin caller and written to the browser disk cache for an hour — defeating the lock semantics the rest of the app enforces. | Route/e2e test: `GET /api/evidence/<valid>.png` on a locked vault ⇒ `423` + `Cache-Control: no-store` → currently **RED** (returns 404/200). |
| **P1-5** | **Corrupted `account.json` = permanent lockout, no in-app recovery** | `packages/core/src/account.ts:268-282` (`readAccount()` returns `null` on any parse/shape error) ⇒ `signIn` `:204`, `recover` `:222`, `verifyPassword` `:168` all throw `AccountAuthError`; `signUp` throws `AccountExistsError` at `:176-178`; wipe path `apps/web/src/actions/vault.ts:150-152` calls `verifyPassword` first; **Delete Local Account is only reachable after unlock** (`/profile` renders `VaultUnlockModal` when locked — measured). | Truncated/garbage `account.json` (power loss, disk error, manual edit) → sign-in fails, recovery fails, setup refuses, wipe refuses, and the delete dialog is behind the unlock the user cannot pass. User must discover `rm -rf ~/.ghostledger` manually. | Core test: write `account.json` = `'{"version":1'` → expect a defined recovery path (surfaced "vault damaged" error + reachable delete/wipe) → currently **RED** (dead end). |
| **P1-6** | **Zero HTTP security headers** | `apps/web/next.config.ts` (whole file, 25 lines) — no `headers()`; measured §2.5: no `Content-Security-Policy`, `X-Content-Type-Options`, `X-Frame-Options`, `Referrer-Policy`, `Permissions-Policy`; `X-Powered-By: Next.js` present. | Local-only blast radius today, but any future `webui` exposure, browser extension, or HTML-injection bug gets no second line of defense; `X-Frame-Options` absence permits clickjacking of the wipe/delete dialogs. | e2e: assert `content-security-policy` (`default-src 'self'`), `x-content-type-options: nosniff`, `x-frame-options: DENY`, `referrer-policy: no-referrer`, `permissions-policy`, and **no** `x-powered-by` on `GET /` → currently **RED**. |

### P2 — Medium (Reliability / A11y / Perf / UX)

| # | Finding | Evidence | Scenario / impact | Failing-first test |
|---|---|---|---|---|
| **P2-7** | **Constrained path traversal in `loadBrokerSpec`** | `apps/web/src/lib/broker-loader.ts:33` (`path.join(brokersDir, id, 'spec.yaml')`, `id` unsanitized) fed by `apps/web/src/app/api/dossier/route.ts:21-22`. `BrokerSpec.id` regex (`broker-spec.ts:56-59`) is **not** applied to the query param. Mitigations: only files literally named `spec.yaml` are reachable, and the lock check (423) runs first. | `?broker=../../<dir>` reads `<repo>/<dir>/spec.yaml` outside `brokers/`; a non-spec file ⇒ unhandled `ZodError`/`ENOENT` ⇒ 500. No `spec.yaml` exists outside `brokers/` today (measured `find`), so impact is limited — but it is an unsanitized path join on request input. | Unit: `loadBrokerSpec('../..')` / `'whitepages/../whitepages'` must return `null` (or throw a typed error) → currently resolves/escapes (**RED**). |
| **P2-8** | **No server-side per-broker concurrent-scan guard; sessions Map never pruned** | `apps/web/src/actions/scan.ts:63-94` (no "already running for this broker" check), `apps/web/src/components/BrokerTable.tsx:121-137` (`handleScan` has no pre-check; guard is only the async `disabled` prop at `:386`); `apps/web/src/lib/sessions.ts:51` (`sessions.set`) with **no** `sessions.delete` anywhere except `resetSessions()` (`:64`). | Double-click / second tab starts two Chromium scans for one broker; the second `sessionId` overwrites component state, orphaning the first session **and** its browser, and its pause resolver can never be reached. Completed sessions accumulate in `globalThis.__ghostledgerSessions` for the server's lifetime. | Web test: two rapid `startBrokerScan('whitepages')` ⇒ second returns an error; after terminal status `sessions.size === 0` → currently **RED**. |
| **P2-9** | **Scan status messages are not announced (WCAG 2.2 AA 4.1.3)** | `apps/web/src/components/BrokerTable.tsx:222-234` plain `<div>{statusMessage}</div>` — no `role="status"`/`aria-live`; measured `aria-live` count = **0** on all 7 routes (only `PauseModal.tsx:68` has `role="status"`, inside a modal that is usually closed). Same pattern in `OptOutRunner`/`ProfileForm`. | Screen-reader users get no announcement of "Scan complete / Scan error / aborted" — the primary feedback channel of the app. | e2e: after a mock scan, `[role="status"], [aria-live]` contains the status text → **RED**. |
| **P2-10** | **No skip-to-content link (WCAG 2.2 AA 2.4.1)** | `apps/web/src/app/layout.tsx` (nav at `:60-90`, `<main>` at `:104`); measured `skipLink:false` on all 7 routes. | Keyboard/SR users tab through 6 header links on every page before reaching content. | e2e: first Tab on `/` focuses an anchor to `#main`/`main` → **RED**. |
| **P2-11** | **Weak focus indicator on text inputs** | `apps/web/src/app/globals.css:171-174` (`.form-input:focus { outline: none; border-color: var(--accent) }` — measured `outline:none`, `box-shadow:none`), vs `.pill:focus-visible` which gets a 2 px outline at `:200-203`. | 1 px border-color change is the only focus cue on all password/PII fields; passes 2.4.7 only barely (contrast of the border itself is fine at 9.1:1, but the affordance is easy to miss). | Visual/a11y test: focused input exposes a ≥2 px outline or 3:1-indicator → **RED** (recommended). |
| **P2-12** | **No explicit SQLite `PRAGMA` hardening / no indexes** | `packages/core/src/vault.ts:167-168` (only cipher+key). `journal_mode` = rollback journal (not WAL); `busy_timeout` only via library default 5000. **Zero** `CREATE INDEX` statements (`grep -n INDEX vault.ts` → none): `evidence.broker_record_id` seq-scanned at `:686`, `audit_log.timestamp` at `:775`, `broker_records.recheck_due` unindexed. | Single-process, ≤10 brokers, ≤hundreds of rows → **measurable impact≈ 0 today**. Risk is future growth + multi-connection (dev + prod against one file) hitting `SQLITE_BUSY` with only the default 5 s busy timeout. | *Measure first:* `EXPLAIN QUERY PLAN` on the three queries; add PRAGMAs/indexes only if a plan or a `BUSY` error appears (else **Won't Fix**). |
| **P2-13** | **Fresh Chromium per dossier PDF, no concurrency cap** | `packages/runner/src/pdf.ts:9` (`chromium.launch` per call); measured **402 ms** and +2 MB RSS per call (total RSS 141 MB). | N parallel `GET /api/dossier` ⇒ N Chromium processes; a local script can exhaust RAM. | Perf test: 4 concurrent dossier requests complete within a budget with ≤1 browser alive at a time (after adding a queue) → currently **RED**. |
| **P2-14** | **Inconsistent destructive-action auth** | `apps/web/src/components/DeleteAccountDialog.tsx:29` → `deleteAccount(value)` (`packages/core/src/account.ts:260-265`) checks only the typed string, **no password**; contrast `actions/vault.ts:146-156` `wipeAllData` which verifies the passphrase first (AGENTS.md rule). | Two paths that destroy the same data with different proof requirements; the weaker one is reachable by anything that can drive the unlocked UI. | Decision needed (see plan) — test asserts whichever rule is approved. |
| **P2-15** | **Unauthenticated, unbounded session endpoints** | `apps/web/src/actions/optout.ts:129-161` (`getSessionStatus`), `:163-185` (`submitHumanAction`) — no session ownership/expiry check; sessions Map lives forever (P2-8). | Any same-origin caller can poll/act on any session id; stale entries expose pause instructions indefinitely. Local-only ⇒ medium. | Covered by P2-8 test (TTL + prune). |

### P3 — Low (Polish / edge cases)

| # | Finding | Evidence | Note |
|---|---|---|---|
| P3-16 | **Runner PII redaction can throw on regex metacharacters** | `packages/runner/src/runner.ts:134-137` — `new RegExp(profile.name_first, 'gi')` unescaped; a name containing `(`, `[`, `*` makes the *catch block itself* throw, replacing the sanitized message with `Invalid regular expression` | Error path only; `city` defaults to `'Unknown'` (`apps/web/src/lib/runner-profile.ts:23`) so the empty-string case is already avoided. |
| P3-17 | **Evidence screenshots cached 1 h** | `api/evidence/[filename]/route.ts:28` `private, max-age=3600` | Should be `no-store` like export/dossier/ledger (AGENTS.md Phase C rule names those three but not evidence). |
| P3-18 | **First-run `/` has no `<h1>`** | measured `h1: null` on `/` when locked; `VaultUnlockModal` renders `LockedScreen`/dialog only | Escape hatch exists ("First time? Set up your vault"), so not a dead end — but a stressed first-run user lands on an unlock dialog with no page heading. |
| P3-19 | **`account.json` perms not re-asserted on rewrite** | `account.ts:195`/`:285` pass `mode: 0600`, which only applies at creation — an existing `0644` file stays `0644` | Add `fs.chmodSync(path, 0o600)` after write. |
| P3-20 | **`vault.meta.json` / `vault.db` created with default `0644`** | `packages/core/src/vault.ts:156` (meta write, no mode) | Salt-only / encrypted-content, so exposure is low; still worth `0600` for consistency. |
| P3-21 | **No rate limit on unlock attempts** | `account.ts:164-172` — 164 ms Argon2id ⇒ ~6 attempts/s | Local process boundary; the real defense is Argon2id against a stolen `account.json`. Won't add limiter infra. |
| P3-22 | **No `prefers-reduced-motion`** | `globals.css` — only `@media (max-width: 900px)`; single `transition: all 0.15s` at `:70` | Motion is 150 ms ⇒ below WCAG 2.2.2/2.3.3 thresholds. Cheap to add, not an AA failure. |

### Won't Fix / Over-engineering (explicitly rejected)

| Idea | Why rejected |
|---|---|
| HSTS header | App is plain `localhost` HTTP; no TLS endpoint to protect — would be cargo-culting. |
| Redis/shared rate limiter, CORS allowlist, middleware auth layer | Single local process, same-origin Next app, no cross-origin clients (AGENTS.md bans analytics/telemetry; skill says shared store only "once more than one process serves traffic"). |
| WAL + `ANALYZE` + indexes "for safety" | Every index taxes writes; tables are ≤ tens of rows. **Measure (P2-12) before adding anything.** |
| Constant-time comparison of `account.email` (`account.ts:204`) | Comparison happens *after* AES-256-GCM auth-tag verification; email is not a secret. JS string compare can't be made constant-time anyway. |
| Zeroing key material in memory (`vault.ts:205` `derivedKeyHex = null`) | V8 strings are not wipeable; `Buffer` zeroing would require rearchitecting the key type for negligible gain in the local threat model. |
| Streaming/chunked export instead of in-memory ZIP | `export.ts:52` builds the bundle in memory; bounded by screenshot count on one machine. No user asked for it. |
| Cloud dependency / microservice / worker queue for scans | Violates the local-first, zero-egress constraint. |

---

## 4. Track-by-Track Summary

### Track 1 — AppSec / IAM / Privacy / Pentest
- **Crypto (good):** Argon2id `m=65536 t=3 p=4` (`account.ts:87-97`, `vault.ts:93-104`), AES-256-GCM wrap with per-key random salt + 12-byte IV (`account.ts:99-109`), recovery key = 20 unbiased chars from a 32-symbol alphabet via `crypto.randomInt` = **100 bits** (`account.ts:124-137`), normalization `trim().toUpperCase()` (`:219`), `0600` on `account.json` (`:195`), no-enumeration + dummy-derivation timing parity (measured 172 vs 174 ms), identical `AccountAuthError` for all failure paths (`:22-27`), wipe verifies passphrase before touching files (`vault.ts:796-837`).
- **Found:** P1-1 (scheme validation), P1-3 (screenshot perms), P1-4 (evidence lock gate), P1-5 (corruption dead end), P1-6 (headers), P2-7 (path traversal), P2-14 (delete-vs-wipe auth), P3-19/20 (perms on rewrite), P3-21 (no rate limit).
- **Verified good:** path traversal on `/api/evidence/[filename]` is **blocked** by `^[a-f0-9-]+-[a-z_]+\.png$` (`route.ts:13`) — no `.`/`/` allowed; ZIP-slip blocked by `assertSafeName` (`zip.ts:38-42`, tested `zip.test.ts` "rejects unsafe entry names"); `Cache-Control: no-store` confirmed on export/dossier/ledger (measured); CSRF on Server Actions covered by Next 15.5.29's Origin check (measured 500 on forged Origin); error messages are generic at the action layer (`account.ts:49,63,76,99` map to fixed strings — except `:49` which echoes raw `err.message`).

### Track 2 — Backend / Runner reliability / DB
- **300 s hang root cause:** P1-2 — `pause_for_human` inside `whitepages` `search_flow` (`brokers/whitepages/spec.yaml:36-46`) + fire-and-forget `void runScanFlow` (`scan.ts:92`) + no overall deadline + no shutdown handler.
- **Session hygiene:** P2-8 (never pruned Map, no concurrent guard), P1-2 (orphan Chromium).
- **DB:** P2-12 (no explicit PRAGMAs/indexes) with measured defaults (§2.4). FKs **are** enforced (measured), so `ON DELETE CASCADE` on `evidence` (`vault.ts:262`) works.

### Track 3 — Performance
Baselines in §2. **Only measurable item:** P2-13 (Chromium per PDF). Everything else (bundle 103 kB, 65 s tests, 75 s e2e, 164 ms Argon2id) is healthy — no micro-optimizations proposed.

### Track 4 — A11y / Brand / Persona
- **Keyboard:** focus trap + Esc rules + focus restore implemented correctly in `apps/web/src/lib/useModalFocus.ts` and covered by 5 e2e tests; measured tab order on 7 routes is sane (header → form, modal traps correctly).
- **AA gaps:** P2-9 (status messages unannounced), P2-10 (no skip link), P2-11 (1 px input focus), `aria-live` count 0 on every route.
- **Contrast (measured):** `--text-muted #7c8aa5` = 5.63:1 on bg, 5.20:1 on surface, **4.69:1** on elevated — all pass AA; `--text-secondary` 7.06–7.63:1; accent 9.14:1. **No contrast failures.**
- **Persona — stressed non-technical user:** first-run `/` shows an unlock dialog with no `<h1>` (P3-18) but does offer "First time? Set up your vault"; forgot-password offline path exists and works (`/signin` → "Use your recovery key", `recoverAccount` `account.ts:104-116`); aborted scan surfaces "Scan aborted … state unchanged" (but not announced — P2-9); overdue dossier/statutory notice implemented and e2e-tested. Dead end found: **P1-5** (corrupted account).
- **Brand:** header badge, type scale and dark tokens match `docs/DESIGN-INSPIRATION.md`; no AI-tell copy spotted in the routes walked.

### Track 5 — Test coverage gaps (concrete missing tests)
1. Non-`https` `BrokerSpec` URL rejection (P1-1).
2. Bounded total scan timeout + browser teardown (P1-2).
3. Screenshot/vault file permission assertion (P1-3).
4. `/api/evidence` returns `423` + `no-store` while locked (P1-4).
5. Corrupted `account.json` recovery path (P1-5).
6. Security-header assertions on `/` and `/api/*` (P1-6).
7. Path-traversal rejection in `loadBrokerSpec` / `?broker=` (P2-7).
8. Concurrent scan guard + session Map pruning (P2-8).
9. `aria-live`/`role="status"` announcement after scan; skip-link tab stop (P2-9/10).
10. Redaction with regex-metacharacter names (P3-16).
11. Dossier concurrency bound (P2-13).
12. Evidence-route filename fuzz (`..%2f`, absolute path, mixed case) — currently *passes* the regex, worth pinning as a regression test.

---

## 5. Reproduction Appendix

### 5.1 `BrokerSpec` accepts hostile URLs (P1-1)
```bash
cd packages/core && node --input-type=module -e "
import { BrokerSpec } from './dist/index.js';
const base={id:'t',name:'T',opt_out_type:'web_form',
 search_flow:[{action:'screenshot',selector:'body',description:'x'}],
 opt_out_flow:[{action:'screenshot',selector:'body',description:'x'}]};
for (const u of ['file:///etc/passwd','javascript:alert(1)',
 'http://127.0.0.1:8080/admin','http://169.254.169.254/latest/meta-data/',
 'data:text/html,<script>','https://evil.example'])
  try { BrokerSpec.parse({...base,url_base:u}); console.log('ACCEPTED',u); }
  catch { console.log('rejected',u); }"
# → ACCEPTED file://, javascript:, 127.0.0.1, 169.254.169.254, data:, https://evil.example
```

### 5.2 SQLite pragmas (P2-12)
```bash
cd packages/core && node -e "
const D=require('better-sqlite3-multiple-ciphers'); const db=new D(':memory:');
for (const p of ['foreign_keys','journal_mode','busy_timeout','synchronous'])
  console.log(p,'=',db.pragma(p,{simple:true}));"
# → foreign_keys = 1, journal_mode = memory(→delete on file), busy_timeout = 5000, synchronous = 2
```

### 5.3 Lock-gate asymmetry (P1-4)
```bash
GHOSTLEDGER_VAULT_PATH=/tmp/gl-vault pnpm --filter @ghostledger/web start &
curl -o /dev/null -w '%{http_code}\n' localhost:3000/api/export                 # 423
curl -o /dev/null -w '%{http_code}\n' 'localhost:3000/api/dossier?broker=x'     # 423
curl -o /dev/null -w '%{http_code}\n' localhost:3000/api/evidence/<uuid>-before_scan.png  # 404 ← no gate
```

### 5.4 Missing security headers (P1-6)
```bash
curl -sD - -o /dev/null localhost:3000/ | grep -iE 'content-security|x-frame|x-content|referrer|permissions|x-powered'
# → only: X-Powered-By: Next.js
```

---

## 6. What I Did NOT Check (honesty)

- **No live-broker testing** — AGENTS.md forbids touching live brokers; `pnpm drift` was not run.
- **No automated a11y scanner** (axe/Lighthouse absent) — findings are scripted keyboard/DOM/contrast measurements, not a full WCAG conformance audit (e.g. reflow at 320 px, zoom to 200 %, and SR-specific announcements were not tested).
- **No formal threat-model review of the statutory-notice/legal copy** beyond `legal-notice.test.ts` coverage.
- **No dependency CVE audit run** (`pnpm audit` not executed — propose as an execution-phase task).
- **Build/e2e timings are single-sample** (±noise); bundle sizes are from one clean build.
- Browser fingerprinting, extension interactions, and multi-browser (Firefox/WebKit) a11y were not exercised — Playwright Chromium only.
