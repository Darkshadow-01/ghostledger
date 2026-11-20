# Phase C Implementation & Test Plan — Accountability, Drift Radar & 10-Broker Scale

> **Status:** DRAFT — awaiting approval. No source files touched yet.
> **Karpathy discipline:** failing-first per item, zero new dependencies, no premature abstractions.

---

## 0. Invariants that must survive Phase C

| Invariant | Where it lives | How it's protected |
|---|---|---|
| `globalThis` singletons (vault handle, session Map) | `apps/web/src/lib/vault-instance.ts`, sessions | untouched |
| Commit-bounded navigation (`waitUntil:'commit'` + 5s `readyState`) | `packages/runner/src/runner.ts` | extracted to one shared helper (D7) so drift reuses it |
| `confirmed_removed` evidence-gated at core | `vault.buildConfirmationEvidence` | untouched; dossier only *reads* evidence |
| Gates 100% offline | `pnpm test` / `eval` / `e2e` | `pnpm drift` is a separate root script, never in turbo pipeline |
| Zero PII: logs, filenames, console, reports | everywhere | dossier/notice filenames are `{uuid}-*.pdf`; drift probes landing pages only (never queries, never fills); existing `assertNoPii` wrappers keep covering e2e |
| `git init` deferred | — | untouched |
| No new runtime deps | package.json files | **zero dependency changes** (playwright, yaml, zod, vitest all pre-existing) |

---

## 1. Decision points (approve / override)

| # | Decision | Recommendation | Rejected alternative & why |
|---|---|---|---|
| D1 | **PDF generation** | **Playwright `page.pdf()`** in `packages/runner/src/pdf.ts` (chromium headless, `setContent` → `pdf()` → Buffer). Runner already owns the playwright dep and browser-launch knowledge; web already depends on runner. Lazy per request, ~0.5s. | Pure-TS PDF writer: ~200 lines of hand-rolled PDF 1.7 text layout/pagination/font handling — bloat. New dep (`pdfkit` etc.): violates zero-new-deps. |
| D2 | **Ledger schema migration** | **SCHEMA_VERSION 3→4**: idempotent `ALTER TABLE audit_log ADD COLUMN prev_hash TEXT, entry_hash TEXT` in `migrateSchema()` (exact pattern of the existing v1→v2 email + evidence-sha256 adds). Chain ordered by **rowid (insertion order)**; genesis `prev_hash = '0'×64`; `entry_hash = sha256(prev_hash + '\n' + canonicalJSON(action, broker_id, timestamp, details))`. | Separate `ledger` table: duplicates audit history, two sources of truth. Hashing evidence rows instead: evidence already has `sha256` file hashes — the *ledger* is what's tamper-evident. |
| D3 | **Drift CLI runner** | **`vitest run --config vitest.drift.config.ts`** (include only `src/drift.cli.ts`). Vitest already runs all TS here; normal `pnpm test` uses default include `**/*.test.ts` so the CLI never runs in gates. | `tsx`/`ts-node`: new dep. `.mjs` entry: can't import TS sources without types (no `any`). |
| D4 | **Drift output** | Write `drift-report.json` at **repo root** + Markdown to stdout; **gitignore it** (regenerable point-in-time canary, same treatment as `graphify-out/`). | Committing the report: stale the moment brokers change. |
| D5 | **`recheck_due` semantics** | **Persist on every scan commit** (incl. zero-target recheck — a check resets the interval) using **real `Date.now()`**, through an optional `recheckDue?` param on `commitWithEvidence → applyTargets → updateBrokerState`. Badge/notice **read** via `appClockNow()` (see D6). Column already exists; nothing writes it today. | Compute-on-read (`updated_at + recheck_days`): a clean recheck wouldn't reset the clock, so a record stays "due" forever until state changes — wrong meaning of `recheck_days`. |
| D6 | **Time-dependent e2e** | **`GHOSTLEDGER_CLOCK_OFFSET_MS` env** (e2e harness sets `+40d`), read **only** by `apps/web/src/lib/clock.ts#appClockNow()` at read sites (due badge, overdue-notice gate). Vault writes/audit timestamps stay on real `Date.now()`. Follows the accepted `GHOSTLEDGER_MOCK_BROKERS` env-hook pattern. Comment in clock.ts: "READ-SITE ONLY". | Skipping time-based e2e: you explicitly require e2e coverage of due-filtering + overdue notice; specs have `recheck_days` min 1, so no same-day-due record is constructible otherwise. |
| D7 | **Bounded-nav reuse** | Extract `gotoCommitBounded(page, url)` from `FlowRunner.runFlow` in runner; FlowRunner and drift driver both call it. Existing stalled tests (evals challenge-entry + e2e stalled×2) prove no regression. | Duplicating the 8 lines in drift: two copies of a safety invariant drift apart. |
| D8 | **Jurisdiction source** | Optional `jurisdiction: z.enum(['ccpa','gdpr','pdpa']).optional()` on `BrokerSpec` (YAML) + UI dropdown override at notice-generation time. All 10 brokers are US-based → `ccpa` default; GDPR/PDPA covered by unit tests + manual override (no fake SG/EU broker invented). | Broker-id mapping table: hardcodes law to a name, unfixable per user. |
| D9 | **Ledger verify surface** | **`GET /api/ledger`** (force-dynamic, `no-store`, 423 when locked) → `{ok, entries, firstBrokenId, tipHash}`. Powers e2e assertion + a small dashboard "Ledger verified" badge. | PDF-only status: unassertable in e2e without a PDF parser (no new deps). |

**Statute citations** (verify exact text when writing templates — source-driven): CCPA/CPRA deletion & opt-out (Cal. Civ. Code §§ 1798.105 / 1798.120) · GDPR Art. 17 erasure · Singapore PDPA cease-retention & correction (**ss. 21 / 25** — amended: the plan's original "s. 22" was wrong; s. 21 is cessation of processing/retention, s. 25 is protection of retention).

---

## 2. Item 0 — `/tmp` cleanup fix (failing-first)

**Failing test first:** add `packages/evals/src/challenge-teardown.test.ts`
- Creates probe dir via `mkdtemp`, spawns `vitest run src/challenge-entry.test.ts` as a **child process** with `TMPDIR=<probe>`, then asserts `readdir(probe)` contains **no** `ghostledger-challenge-*` entry.
- **RED now** (afterAll never removes the dir — confirmed leak, one dir per `pnpm test`/`pnpm eval` run).

**Fix:** `packages/evals/src/challenge-entry.test.ts` — add `fs.rmSync(screenshotsDir, {recursive:true, force:true})` to the existing `afterAll` (alongside socket/server teardown). → GREEN.

**Files:** modify `challenge-entry.test.ts`; add `challenge-teardown.test.ts`. Cost: ~10s on `pnpm test`.

---

## 3. Item 1 — Hash-chained ledger, legal notices, PDF dossier

### Files

| Op | File | Content |
|---|---|---|
| mod | `packages/core/src/vault.ts` | `SCHEMA_VERSION = 4`; audit_log DDL + `prev_hash`/`entry_hash`; idempotent `migrateSchema()` adds; `logAudit` computes chain (prev = last rowid's `entry_hash`); `getAuditLog()` returns hash fields; `verifyLedgerChain()` delegates to pure module |
| add | `packages/core/src/ledger.ts` | pure: `canonicalAuditPayload()`, `computeEntryHash(prev, payload)`, `verifyLedgerChain(entries)` → `{ok, entries, firstBrokenId?, tipHash}` |
| add | `packages/core/src/legal-notice.ts` | pure: `generateLegalNotice({jurisdiction, spec, record, profile, now})` → string; returns `null` unless `state ∈ {submitted, reappeared}` **and** overdue (`recheck_due <= now`, D5); three templates; unknown jurisdiction throws loud |
| add | `packages/core/src/dossier.ts` | pure: `buildDossierModel(vault, brokerId, now)` → chronological sections: initial exposure (found_at + before_scan sha256) → submission receipt (submitted_at + after_submit sha256) → recheck events (audit) → chain-verify status → statutory notice; renders to HTML for D1 |
| mod | `packages/core/src/index.ts` | exports |
| add | `packages/runner/src/pdf.ts` | `renderPdf(html): Promise<Buffer>` — chromium `headless:true` (always, regardless of `GHOSTLEDGER_HEADLESS`), `setContent` → `page.pdf()` |
| mod | `packages/runner/src/index.ts` | export |
| add | `apps/web/src/app/api/ledger/route.ts` | GET, `force-dynamic`, `no-store`, 423 locked (D9) |
| add | `apps/web/src/app/api/dossier/route.ts` | `GET ?broker=<id>`: 404 unknown broker / no record, 423 locked, `application/pdf`, `Cache-Control: no-store`, filename `{uuid}-dossier.pdf` |
| add | `apps/web/src/lib/clock.ts` | `appClockNow()` (D6, read-sites only) |
| mod | `apps/web/src/app/broker/[id]/page.tsx` | "Download Dossier" link + statutory-notice section (visible when overdue) |
| mod | `apps/web/src/components/BrokerTable.tsx` | "Ledger verified (N)" footer badge (D9) |

### Failing-first tests
1. **Chain write:** vault with ≥3 `logAudit` calls → `verifyLedgerChain()` `ok:true`, tip hash stable. RED (columns/verify absent).
2. **Chain tamper:** take `getAuditLog()` output, mutate one entry's `details` in the array → verify reports `firstBrokenId` at the right index; two-entry chain with wrong prev fails. RED.
3. **Migration:** existing pattern of the v1 test — create vault, `DROP COLUMN prev_hash/entry_hash` on the raw db, reopen → columns restored, chain verifies. RED.
4. **Notice gating:** `confirmed_removed`/`found` → `null`; overdue `submitted` → CCPA text contains statute cite + broker name + `profile_url`; `reappeared` → eligible; bad jurisdiction → throws. RED (module absent).
5. **Dossier model:** record with before+after evidence → sections in chronological order, each carrying sha256, chain status embedded, notice appended when overdue. RED.
6. **Route:** covered by e2e (Item 4) — web has no unit-test harness; don't invent one.

---

## 4. Item 2 — Broker Drift Radar (`pnpm drift`)

### Files

| Op | File | Content |
|---|---|---|
| add | `packages/evals/src/drift/drift-classify.ts` | pure: `DriftProbe` type `{brokerId, url, phase:'search'\|'opt_out', navError?, httpStatus?, challengeMarkers: string[], selectors: Record<string,boolean>}`; `classify(probe)` → `healthy \| selector_drifted \| challenge_gated \| unreachable` (priority: unreachable > challenge_gated > selector_drifted > healthy); `detectChallenge(html)` string-marker fn (cf-challenge, turnstile, "Checking your browser", captcha widget) |
| add | `packages/evals/src/drift/drift-classify.test.ts` | offline fixture tests: **one per classification** + challenge-marker detection from canned HTML snippets |
| add | `packages/evals/src/drift/drift.cli.ts` | live canary: iterate `brokers/*/spec.yaml`; per broker: `gotoCommitBounded()` (D7) on `url_base` and opt-out landing; `locator.count()` for spec selectors (**no fill, no submit, no query — zero PII**); 2s fixed delay between brokers (`shortcut: fixed 2s rate limit, add --delay flag if brokers exceed ~20`); aggregate → `drift-report.json` + Markdown stdout |
| add | `packages/evals/vitest.drift.config.ts` | include only `src/drift.cli.ts`, long timeout |
| mod | `packages/evals/package.json` | `"drift": "vitest run --config vitest.drift.config.ts"` |
| mod | `package.json` (root) | `"drift": "pnpm --filter @ghostledger/core build && pnpm --filter @ghostledger/evals drift"` |
| mod | `.gitignore` | `drift-report.json` (D4) |
| mod | `packages/runner/src/runner.ts` | extract `gotoCommitBounded` (D7) |

**Design constraint (zero PII):** drift checks **landing-page** selector presence only. Post-search result pages would require name queries = PII → prohibited by AGENTS.md; the canary verifies entry/opt-out form structure, which is what drift actually breaks on.

**Not a gate:** `pnpm drift` is opt-in live network, never referenced by `test`/`eval`/`e2e` turbo tasks.

### Failing-first tests
- 4 classification tests (canned probes) + 1 challenge-marker test. RED before `drift-classify.ts` exists.
- The live CLI itself has no offline test (it *is* the canary); its classifier — the part that must be trustworthy — is 100% offline-tested, per your spec.

---

## 5. Item 3 — Scale to 10 brokers + Due-for-Recheck queue

### The 7 new brokers (live inspection → sanitized fixtures → YAML → offline evals, in that order)

| Broker | Flow type | `opt_out_type` | Inspection notes |
|---|---|---|---|
| **Intelius** | email-verification | `email` | opt-out form → confirmation email link |
| **PeopleLooker** | email-based request | `email` | **amended: replaces Radaris** (live: "Transferred by Court Order" — site dead) |
| **FastPeopleSearch** | profile-URL self-service | `web_form` | URL-based opt-out landing |
| **TruePeopleSearch** | web-form | `web_form` | form + occasional email confirm |
| **MyLife** | CAPTCHA-gated | `captcha_gated` | challenge on entry; representative fixture (BeenVerified precedent) |
| **US Search** | profile-URL removal | `web_form` | URL + email form |
| **PeopleFinders** | profile-URL removal | `web_form` | **amended: replaces PeekYou** (live: "Domain Update" — parked) |

Inspection rules: headed browser, landing + opt-out pages only, **never** fill/submit/pass PII, human passes challenges, `waitUntil:'commit'` + 5s poll. Where 403/Cloudflare blocks automation → **representative sanitized fixture with rationale comment** (established `fixtures/beenverified` precedent) — see Risk R1.

### Files

| Op | File | Content |
|---|---|---|
| add ×7 | `brokers/{intelius,peoplelooker,peoplefinders,fastpeoplesearch,truepeoplesearch,mylife,ussearch}/spec.yaml` | pass `BrokerSpec.parse` + `assertSafetyInvariants` + `requireFoundIf` |
| add ×21 | `fixtures/<id>/search-results.html`, `fixtures/<id>/optout-page.html`, `fixtures/no-listings/<id>.html` | sanitized, zero PII, rationale header comments |
| mod | `packages/evals/src/broker.test.ts` | add the 7 ids to the enumerated list (verify it's id-list vs `readdirSync` — if hardcoded, switch to readdir so the suite auto-expands) |
| add | `packages/core/src/recheck.ts` | pure: `computeRecheckDue(recheckDays, anchorTs)`, `isRecheckDue(record, now)` (D5) |
| mod | `packages/core/src/vault.ts` | optional `recheckDue?` on `updateBrokerState` (D5) |
| mod | `apps/web/src/lib/transitions.ts` | thread `recheckDue` through `commitWithEvidence`/`applyTargets` (incl. `commitUnchanged` — recheck resets clock) |
| mod | `apps/web/src/actions/scan.ts` | `finishScan` passes `recheck_due = Date.now() + spec.recheck_days·86400e3` (real clock) |
| mod | `apps/web/src/lib/broker-loader.ts` | **replace hardcoded `['spokeo','whitepages','beenverified']`** with `readdirSync(brokersDir)` (auto-discovery — the "UI wiring" is then verification-only) |
| mod | `apps/web/src/components/BrokerTable.tsx` | **"Due for Recheck" filter button** + per-row due badge (reads `recheck_due` via `appClockNow()`) |

### Failing-first tests
1. `recheck.test.ts` (core, offline): due/not-due/exact-boundary with injected `now`; recheck resets interval (anchor moves forward). RED first.
2. Offline evals for all 7 brokers: existing parameterized suite (search found / not_found / opt-out pauses / abort / spec invariants) must go green **before** touching UI — RED until fixtures+YAML land.
3. Due-filter UI + notice visibility: e2e (Item 4).

---

## 6. Item 4 — E2E expansion + docs (last)

### E2E (`apps/web/e2e/`)

`harness.ts`: `startNextServer` gains `GHOSTLEDGER_CLOCK_OFFSET_MS=3456000000` (+40d, D6) — harmless to existing tests (nothing reads `recheck_due` today) — plus dossier helpers (PDF magic-byte + header asserts).

Four new tests in `lifecycle.e2e.test.ts`, inserted **after** the reappeared test (T7) and **before** export/wipe (state = `reappeared`, evidence + audit rich; wipe still to come):

| New test | Asserts | RED because |
|---|---|---|
| hash-chain verification | `GET /api/ledger` → `ok:true`, `entries ≥ 4`, `no-store` | route 404 |
| dossier download | `GET /api/dossier?broker=spokeo` → 200, `application/pdf`, `Cache-Control: no-store`, body starts `%PDF-`, uuid filename | route 404 |
| legal notice | broker page shows statutory-notice section (reappeared + overdue via offset) with statute text | section absent |
| due-for-recheck filter | filter shows Spokeo (scanned, due), hides Whitepages/BeenVerified (never scanned → no `recheck_due`) | filter absent |

Existing file-level zero-PII wrapper (console + server stdout/stderr) covers all four automatically; dossier URL carries only a broker id (no query PII).

**Expected gate deltas:** `pnpm test` 98 → ~111 (Item 0: 1, ledger: 3, notice: 4, dossier model: 1, recheck: 3, drift: 5 — exact count at implementation) · `pnpm eval` 16 → ~51 (+7 brokers × 5) · `pnpm e2e` 11 → 15 · typecheck 4/4 unchanged · **`pnpm drift` not a gate**.

### Docs
- `docs/TRD.md`: §2.2 audit_log columns + `SCHEMA_VERSION 4`; new ledger/hash-chain section; legal-notice generator contract; dossier endpoint contract; drift radar command + classifications; `recheck_due` persistence + `GHOSTLEDGER_CLOCK_OFFSET_MS`; header → Phase C.
- `docs/PRD.md`: §4.4 due-for-recheck queue; new §4.6 legal notices & dossier; drift radar in metrics; header → Phase C.
- `AGENTS.md`: Phase C rules — audit rows only via `logAudit` (chain integrity); `appClockNow()` read-sites only; drift never fills/submits/queries and is not a gate; dossier `no-store` + uuid filename; notice templates pure, zero network.

---

## 7. Execution order (failing-first, item by item)

```
Item 0 (leak fix) → Item 1 (core ledger→notice→dossier→routes) → Item 2 (classifier→CLI)
→ Item 3 (inspect 7 brokers→fixtures→YAML→evals green→recheck+UI) → Item 4 (e2e→docs)
Full gate after each item: pnpm typecheck | test | eval | e2e  (drift run once at the end, manually)
```

## 8. Risks

- **R1:** Live inspection of 7 brokers may be challenge/403-blocked (MyLife especially). Fallback = representative sanitized fixtures with rationale (precedented). **Acceptance needed:** item proceeds with fallback where live capture fails; no CAPTCHA solving, ever.
- **R2:** `page.pdf()` spawns chromium per dossier request (~0.5s, local, lazy) — acceptable for local-first; noted so it's not a surprise.
- **R3:** Added UI (notice section, filter, badge) may collide with existing strict-mode locators — full suite run after each insertion catches it (proven pattern from Phase B T6).
