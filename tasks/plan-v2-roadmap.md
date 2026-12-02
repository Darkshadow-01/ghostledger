# GhostLedger v2 Roadmap — approved implementation plan

**Repo:** `2d2c078` · `v1.1.0` · baseline 433/433 tests, lint 0/0, `security:scan` clean, build 760 KB
**Written:** 2026-12-02, after reading every cited file. **No source code changed yet.**

**Approved decisions:** `server.ts` split deferred to Wave 3 (one mechanical commit) · real catalogue check
approved, including retiring rows · SRI post-build script, zero new deps · reply parser experimental and
non-advancing from `unknown` · Stripe webhook verified by hand-rolled HMAC-SHA256, no SDK.

---

## 0. Corrected premises (source beats the audit)

**0.1 `P0-3` (ledger v7) is already done — dropped.**
`src/lib/account-vault.ts:55` sets `CURRENT_SCHEMA_VERSION = 6` with the comment *"v6 bound `entry.id` into
the ledger pre-image"*; `computeEntryHash` pushes `entry.id` at `:146`; `src/lib/ledger-chain.test.ts:135`
already asserts *"rejects a mutated id (bound into the pre-image since schema v6)"*. No v7, no migration.

**0.2 `P0-2` is smaller than described.**
`server/db.ts:366` already enables `PRAGMA secure_delete = ON`, so SQLite zeroes freed page content. Missing:
`wal_checkpoint(TRUNCATE)` (WAL frames survive), `VACUUM`, a documented backup window, and a receipt. The
random-byte envelope overwrite in the brief is redundant and is not implemented.

**0.3 `security:scan` already fails on DOM sinks.**
`server/scan.ts:47` matches `{@html`, `.innerHTML =`, `dangerouslySetInnerHTML` across `src/` and `server/`
with zero hits today. The real gap is `eval`, `new Function`, `.srcdoc`, and an allowlist mechanism.

**0.4 Dead PII columns.** `server/db.ts:147-150` still declares `first_name/last_name/city/state` in the base
`CREATE TABLE users` although migration v2 dropped them. Fresh databases carry four dead PII-shaped columns.

---

## Wave 1 — security prerequisites and engineering debt

### 1.1 Browser runtime lockdown

- `frame-ancestors 'none'` when `isProduction`, `'self'` otherwise; drop every Google origin
  (`server/security.ts:266`). New assertions in `server/security.test.ts` (none exist today).
- `require-trusted-types-for 'script'` + `trusted-types ghostledger`. Playwright boot smoke. If a dependency
  breaks, the header moves to `Content-Security-Policy-Report-Only` and violations are logged to
  `security_events` — never silently dropped.
- `scripts/sri.mjs`: ~40 lines, no deps, hashes every `dist/assets/*`, rewrites `dist/index.html`, exits
  non-zero if a tag is left unsigned. Wired as `build` post-step.
- `server/scan.ts`: add `eval(`, `new Function(`, `.srcdoc =`; support `// security-scan-allow: <sink> <why>`
  on the same line. New `server/scan.test.ts` proves a fixture with each sink fails and an allowlisted line
  passes.

### 1.2 Erasure and deletion receipt

- `DELETE /api/account`: existing cascade, then `PRAGMA wal_checkpoint(TRUNCATE)` + `VACUUM` (failure logs,
  never 500s a completed deletion).
- Receipt: `sha256(userId | deletedAt | envelopeDigest)` returned in the response; copyable, no PII.
- Remove the four dead columns from the base `CREATE TABLE users`.
- **Red test** (`server/db-retention.test.ts`): seed an envelope containing `MARKER-<32 hex>`, delete through
  the route, read `test.db`, `-wal`, `-shm` as bytes, assert the marker is absent. Also assert a fresh DB's
  `PRAGMA table_info(users)` has no `first_name`.

### 1.3 Catalogue freshness

- `last_verified: string | null` on `BrokerSpec` (`src/types/ghostledger.ts`) — nullable, never invented.
- `scripts/verify-catalog.ts`: rate-limited HEAD→GET over the 101 `opt_out_url`s, writes the real UTC date,
  retires non-2xx rows. Run once, commit the data.
- Gate in `src/lib/brokers.test.ts`: any `verified` row with `last_verified` null or older than 45 days fails.

### 1.4 Import cycle

- Extract `computeEntryHash`, `verifyLedgerChain`, `GENESIS_HASH`, `migrateAuditLogV5ToV6` into
  `src/lib/ledger.ts` with zero imports from `account-vault` or `zip-import`; both import from it.
- New `src/lib/import-graph.test.ts`: parse relative imports, assert no cycle. Written red first.

### Wave 1 exit gate

`npm test`, `npm run lint`, `npm run build` (SRI verified in `dist/index.html`), `npm run security:scan`,
Playwright Trusted Types boot smoke, zero-PII DB grep. **Stop and report diffs, test counts, and the new
`verified`/`retired` catalogue counts.**

---

## Wave 2 — discovery, verification, guided submission (not started)

- Discovery runs in the **MV3 extension**, not the SPA: brokers send no CORS headers. Existing scan flows use
  fixture selectors (`#optout-form`), which is exactly the PIVOT-memo failure. Replace with generic
  `readyState` + settle + top-N card capture; no per-broker selectors.
- `externally_connectable` currently allows only `localhost` — production origin is a Wave 3 item.
- GO/NO-GO: ≥5 of 10 brokers yield a true `high` match in <3 min; precision measured on a ≥100-card labelled
  corpus (zero wrong `high`), because 5% is unmeasurable at n=10.
- `EvidenceItem.source: 'user_attested' | 'probe_verified'`; a probe reporting `record_present` blocks
  `confirmed_removed`; the SPA cannot mint `probe_verified`.
- Reply parser: generic extractor, user-initiated, never advances on `unknown`; per-broker patterns only for
  real samples.

## Wave 3 — IA, ops, billing (not started)

- `server.ts` split in one mechanical commit; 4-destination IA; Proof as a document.
- Zero-PII structured logs with an allowlist and a PII-grep test; DB/WAL size alerts; backup runbook.
- Billing gates the signed catalogue freshness feed (`GET /api/catalog`), the only server-controlled surface.
  Vault, ledger, dossier export and deletion stay free forever. Stripe webhook HMAC-SHA256, idempotent on
  `stripe_event_id`.

## Permanent refusals

No CAPTCHA solving or anti-bot bypass. No server-side plaintext PII. No recovery-key escrow. No analytics or
telemetry SDK. No charge for export, deletion, or the dossier.
