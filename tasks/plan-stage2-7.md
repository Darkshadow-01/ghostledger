# Stage 2.7 — Vault ZIP Restore & Broker Catalog Truthfulness

Status: **APPROVED** (plan gate passed in-session; both waves authorized).
Base: `22c0fb3` on `main` (Stage 2.6). All 9 prior gates green (280/280 unit).

## Objective

1. **Hygiene** — add `graphify-out/` to `.gitignore`.
2. **Wave A** — strict, defensive ZIP reader/validator (`src/lib/zip-import.ts`)
   + `restoreVaultFromZip` orchestration + "Restore from Backup ZIP" UI in
   ProfileView (password + type-`RESTORE` confirmation, re-encrypt into the
   active vault, sync via `PUT /api/vault`).
3. **Wave B** — audit all **62** `pending_inspection` entries (57 factory rows +
   5 explicit; the objective's "57" counted the factory rows only) into
   `verified` or `retired`, plus a catalog invariant test.

## Wave A — security bounds (enforced on actual bytes read, never header claims)

| Bound | Value | Rationale |
|---|---|---|
| Compression method | must be 0 (store) | export guarantees it; kills deflate ZIP-bombs |
| Entries | ≤ 512 | evidence-count headroom |
| Name | ≤ 200 bytes, UTF-8, no NUL, allowlist | ZIP-slip |
| Allowlist | exactly `manifest.json`, `ledger.json`, `profile.json`, `evidence/<uuid>.<png\|jpg\|bin>` | stricter than traversal rejection |
| JSON entry | ≤ 264 KB | ~800 audit entries |
| Evidence entry | ≤ 1.5 MB | receipt screenshots |
| Total uncompressed | ≤ 3 MB | keeps post-restore envelope under the 6 MB `PUT /api/vault` cap |

## Wave A — validation pipeline (reject at first failure)

1. EOCD → central directory → local headers: in-bounds offsets, consistent
   counts, per-entry **CRC-32**, duplicate names rejected.
2. Entry-name allowlist + traversal / absolute / backslash / NUL rejection.
3. `manifest.schema_version === 5`; `counts.*` must equal actual lengths.
4. `profile.account_email === session.account.email` (cross-account refused).
5. Shape checks: record states ∈ enum, safe-int timestamps, 64-hex sha256,
   evidence kind enum; `custom_brokers` re-validated via
   `validateCustomBrokerInput` (no catalog collisions, unique domains).
6. Evidence integrity: every meta `broker_id` ∈ records, every meta has its
   file, **SHA-256(bytes) === meta.sha256**; rebuild `record.evidence`.
7. **`verifyLedgerChain(audit_log)` must be valid.**
8. Rebuild `updated_at` = max(known timestamps, exported_at); append a
   `vault_restored` audit entry (counts-only summary, zero PII); re-verify.
9. `exposure` + `created_at` preserved from the active vault (never exported).

## Wave A — module split (house pattern)

- `src/lib/zip-import.ts` — pure `parseRestoreArchive(bytes): RestoredBundle`
  (no session, no crypto). `crc32` exported from `zip.ts`.
- `account-vault.ts` — `restoreVaultFromZip(session, bytes, {password,
  confirmationText})`: password check first (wipe pattern:
  `unwrapMasterKey` try/catch) → `confirmationText === 'RESTORE'` → parse →
  rebuild → `encryptVaultJson(session.vaultKey, …)` → `serializeVaultEnvelope`
  → `syncVaultOnServer({vaultEnvelope, nextRecheckAt})` → swap session only
  after sync succeeds. Failures never mutate the session.
- ProfileView Data & Reset pane: Restore card between Export and Wipe
  (file input `.zip` + size cap → parse preview counts → password + type
  `RESTORE` → submit). App owns `onRestoreBackup`.

## Wave A — additive export fix (legacy-compatible)

Evidence meta gains `file_name`, `mime_type`, `note`; records gain
`updated_at`. Importer falls back for old archives (ext→mime,
`file_name = id.ext`, `note = ''`, computed `updated_at`).

## Wave A — failing-first tests (`src/lib/zip-import.test.ts`)

1. Round-trip export→parse deep-equals original (evidence + chain + customs).
2. ZIP-slip: `../evil`, `/abs`, `evidence/../../x`, `C:\x`, NUL → reject.
3. Unknown entry / duplicate names → reject.
4. Deflated (method 8) entry → reject.
5. CRC corruption / truncation / out-of-bounds offsets → reject.
6. Bounds: >512 entries, oversized JSON, >3 MB total, header/actual mismatch.
7. Evidence SHA-256 mismatch / missing file / orphan meta broker_id → reject.
8. Broken ledger chain / manifest counts mismatch → reject.
9. Wrong account_email / bad schema_version / invalid state / invalid custom → reject.
10. Orchestrator: happy path syncs with `nextRecheckAt`; wrong password and
    wrong confirmation each leave the session untouched.
11. Additive fields round-trip; legacy archive still restores.

## Wave B — audit rules (evidence recorded per entry in `notes`)

1. Probe `https://<domain>` (browser UA, timeout, 2 tries): DNS/TLS/HTTP
   outcome, parked-page fingerprints, redirect target.
2. If alive: scrape homepage for opt-out signals (`/opt-out`, `optout`,
   `do-not-sell`, `privacy`, `removal`, `suppress`), fetch the candidate path;
   corroborate via websearch when ambiguous.
3. **verified** ← domain alive AND a real opt-out URL confirmed reachable (or
   independently documented). `search_url`/`opt_out_url` = discovered paths,
   `flow_type` from the observed form, `requires_*` from the observed page
   (ambiguous → keep `true`, the safe over-warn default). Notes =
   `Reviewed 2026-11-30: …`.
4. **retired** ← NXDOMAIN / refused / timeout / parked / 404 / spam redirect,
   or alive with no discoverable opt-out surface, or bot-walled with no
   corroborating opt-out URL. Notes = `Retired 2026-11-30: <reason>`.
   We never label `verified` something we could not reach.
5. No entry keeps `search_url === opt_out_url === url_base`.

## Wave B — `retired` handling

- `SpecVerificationStatus` += `'retired'`.
- DashboardView: default-hidden filter becomes `pending ∪ retired`; toggle
  label `Show/Hide unverified & retired (N)` (keeps smoke's
  `/^Show unverified/` prefix); retired rows badge "Retired".
- CommandLauncher skips retired; BrokerDetailView header + PauseModal copy get
  a retired branch; sweep queue and ⌘K exclude retired.
- Extension untouched: `SPEC_KEYS` asserted ⊆ verified pre-flight.

## Wave B — failing-first tests (`src/lib/brokers.test.ts`)

1. Zero `pending_inspection` in `BROKER_SPECS`.
2. Every `verified`: https URLs parse, host consistent with `url_base`,
   `opt_out_url` pathname ≠ `/`, notes lack pending text.
3. Every `retired`: notes carry `Retired <date>:` reason; no retired entry in
   the extension slice.
4. Structural: unique ids, enums, `recheck_days` in range.

## Gates (9, unchanged)

`npm test` (280 → ~310, recorded) · `npm run lint` · `npm run build` ·
`npm run security:scan` · `npm run eval:extension` · `e2e-stage1` (9/9) ·
`e2e-stage2-extension` (7/7) · `smoke-stage1` (7/7) ·
`e2e-stage2-6-custom` (8/8) — plus `.data/ghostledger.db` untouched, zero
temp files, `graphify-out/` gitignored, single clean commit, zero new runtime
deps.

## Deferred (non-goals)

Export of `exposure` (kept active-side on restore) · merge-mode restore ·
restore-into-empty-account · browser E2E for the restore file-input UX
(unit-tested only — stated risk) · catalog edit/delete UI.

## Risks

- Some of the 62 may be alive-but-undocumented → `retired` with an honest
  "could not verify" reason rather than a fake `verified`.
- `extension/guards.test.ts` raw-text spec parsing is brittle — avoided by
  never touching verified entries (pre-flight asserts SPEC_KEYS ⊆ verified).
