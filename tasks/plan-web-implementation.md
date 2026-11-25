# Plan: `web-implementation` — approved design → `apps/web` (two slices)

Design: `ghostledger-design.figcraft` md5 `314a2283c14d16938ec2386ab12474b8` (Gate 2, approved
2026-11-24) · Grammar: `docs/DESIGN-INSPIRATION.md` §4 (normative) · Auth spec: `docs/SPEC-auth-design.md`
· Tasks: `tasks/todo-web.md`

**Gate status:** plan + todo written → **awaiting user approval → then Slice 1 code.**
Nothing in `apps/web/` or `packages/` is touched before that approval.

**Scope rule (hard):** Slice 1 = `apps/web` only (pages 01–06). Zero edits to
`packages/core|runner|evals`, `brokers/`. Slice 2 = `packages/core` + `apps/web` (pages 07–09),
starts only after Slice 1 passes all 4 gates.

---

## 1. CSS token sheet (exact, from page `01 · Design System` + §4.1)

Replaces the `:root` block in `apps/web/src/app/globals.css`. System/local fonts only, zero egress.

| Token | Value | Notes |
|---|---|---|
| `--bg-app` | `#0a0c10` | app background (was `--bg-primary`) |
| `--bg-surface` | `#12161f` | header, cards, table (unchanged name) |
| `--bg-elevated` | `#1a202c` | modals, popovers, row hover (was `--bg-surface-elevated`) |
| `--border` | `#27303f` | 1px hairlines only (was `--border-color`) |
| `--text-primary` | `#f0f4f8` | headings, body (unchanged) |
| `--text-secondary` | `#94a3b8` | labels, meta, table headers (unchanged) |
| `--text-muted` | `#7c8aa5` | captions, timestamps — **was `#64748b` (4.1:1, fails AA)** |
| `--accent` | `#38bdf8` | links, primary buttons, active nav (was `--accent-blue`) |
| `--accent-hover` | `#0284c7` | hover background only (was `--accent-blue-hover`) |
| `--ok` | `#22c55e` | removed / verified (was `--accent-green`) |
| `--warn` | `#f59e0b` | pending / recheck (was `--accent-amber`) |
| `--danger` | `#ef4444` | icons, borders, tints (was `--accent-red`) |
| `--danger-text` | `#f87171` | **new** — danger **text** on `--bg-elevated` (7.1:1 / 5.9:1); text only, never bg |
| `--accent-soft` | `#7dd3fc` | light accent, ≤12px annotations only |
| `--font-sans` | `-apple-system, BlinkMacSystemFont, 'Segoe UI', Roboto, Helvetica, Arial, sans-serif` | unchanged |

Rename map: every `var(--bg-primary)` → `var(--bg-app)`, `--bg-surface-elevated` → `--bg-elevated`,
`--border-color` → `--border`, `--accent-blue[-hover]` → `--accent[-hover]`, `--accent-green` →
`--ok`, `--accent-amber` → `--warn`, `--accent-red` → `--danger` (plus `--danger-text` where §4.1
says danger text). Applied across all files in §3 in the same commit as the component rewrite.

Also from page 01: flat scrims, 1px hairlines, **no shadows/gradients/glassmorphism**, radius/border
values as drawn; zero new runtime deps; all icons inline SVG (no emoji anywhere — current UI has
`⚙️` and `⚠️` in `page.tsx` / `ProfileForm.tsx`).

## 2. E2E contract preservation (harvested from `apps/web/e2e/`)

Must keep resolving identically (selectors/copy asserted today, 17 e2e green baseline):

| Contract | Where asserted | Rule |
|---|---|---|
| `#nameFirst #nameLast #email #city #state #phone #passphrase` | harness `completeProfileSetup` | keep input ids + labels |
| `Save Encrypted Profile` button | harness | keep exact name |
| `Profile saved securely in local encrypted vault.` | harness | keep exact copy |
| `Unlock Local Privacy Vault` (heading) | lifecycle | keep exact copy |
| `Continue (I have completed this step)` | lifecycle/harness | keep exact name |
| `Removal Dashboard` (h1) | lifecycle | keep exact copy |
| `Ledger verified (N)` via `data-testid="ledger-badge"` | lifecycle | keep testid + copy |
| `#profileUrl`, `span.badge` | lifecycle | keep |
| `data-testid="due-filter"`, `data-testid="recheck-due-badge"` | lifecycle | keep testids |
| `/Wipe All Local Data/` | lifecycle (regex) | keep exact label text |
| `/^Scan complete:/`, `Scan error`, `found` exact | stalled.e2e | keep exact copy |
| `confirmed removed` exact | lifecycle | keep exact copy |
| `[PROFILE_INCOMPLETE]` | lifecycle | keep exact copy |
| `COMPLETED` badge | OptOutRunner | keep exact copy |
| `Save Encrypted Profile` … all ProfileForm input ids above | harness | keep |

**Migrated wipe flow** (`lifecycle.e2e.test.ts` 233–255 + harness `dialogMessages`/`setPromptReply`):
native `confirm()`+`prompt()` in `ProfileForm.handleWipe` (lines 104–116) is replaced by the
in-app Wipe modal (design 05). Polls become visible-text assertions:
- wrong passphrase → `Incorrect passphrase — nothing was deleted.`
- success → keep `router.push('/')` behavior; assert dashboard re-renders (vault gone) instead of
  the `alert` string (the `alert('Vault and local data wiped successfully.')` call is removed with
  the native dialog; harness dialog hooks stay in place for any remaining dialogs but are no longer
  used by wipe).
- Cancel path: modal closes, nothing deleted (no dialog events at all).

**New a11y/keyboard assertions (add to e2e):**
1. PII masked by default on Setup + Broker Detail (input `type="password"`/masked value, no PII in
   DOM until `Reveal`); `Reveal` is a `button` with `aria-pressed` (toggle false→true→false).
2. `Lock Vault` (layout header) visible; clicking locks and returns to unlock UI.
3. Escape: Unlock modal **closes** on Esc; Pause modal **closes** on Esc; Wipe modal **does not**
   close on Esc (assert still visible after `Escape`).
4. Wipe modal initial focus = `Cancel` (`document.activeElement`).
5. Focus trap: Unlock modal cycles focus inside (no escape to page); focus restored to trigger on close.
6. Export ZIP link/`GET /api/export` response has `Cache-Control: no-store` (already true — assert
   to prevent regression) + unencrypted-export warning text visible on Dashboard.
7. Zero external network requests during full lifecycle run (page `request` listener → assert only
   `localhost` origins); zero PII in console (existing assertion retained).

## 3. Slice 1 file-by-file map (pages 01–06)

| File | Change |
|---|---|
| `src/app/globals.css` | new token sheet (§1), utility classes replacing inline styles (`.card`, `.btn-*`, `.badge`, `.form-input`, `.hairline`, `.modal-scrim`), system font stack kept |
| `src/app/layout.tsx` | App Shell per design 01: `Lock Vault` button (calls existing `lockVault()` from `actions/vault.ts`, currently unused by UI), ledger badge stays `data-testid="ledger-badge"` with `Ledger verified (N)` copy, nav `Dashboard` / `Profile & Vault`, status dot + `Locked`/`Unlocked` text |
| `src/app/page.tsx` | Dashboard 02: KPI strip, filter pills, export warning copy (`Export My Data downloads your vault as an unencrypted ZIP — anyone with the file can read it.` — keep exact), remove `⚙️` emoji → inline SVG, `Removal Dashboard` h1 kept |
| `src/app/setup/page.tsx` | Setup 04 shell (section order per design), passes through ProfileForm rework |
| `src/app/broker/[id]/page.tsx` | Broker Detail 03: pre-flight checklist 5/5, masked profile URL (`••••••••` pattern), state timeline; keep `#profileUrl`, `span.badge` |
| `src/app/evidence/[id]/page.tsx` | token/typography cleanup only (copy/state strings unchanged: `toUpperCase`, `ev.kind.replace`) |
| `src/components/ProfileForm.tsx` | first-run passphrase block restyled per 04; PII inputs default-masked (`Reveal` toggle, `aria-pressed`); replace native `confirm`/`prompt` wipe with **WipeModal**; keep all input ids, `Save Encrypted Profile`, save copy, `[PROFILE_INCOMPLETE]` path |
| `src/components/WipeModal.tsx` | **new** — design 05 Wipe: counts list, `Confirm with your passphrase`, wrong-passphrase copy, Cancel first + focus starts on Cancel, **Escape never closes**, destructive button `Wipe All Local Data` |
| `src/components/VaultUnlockModal.tsx` | design 05 Unlock: `Unlock Local Privacy Vault`, `Show` toggle (not `aria`-less password only), disabled until 8 chars, focus trap + restore, Esc closes, no auto-submit |
| `src/components/PauseModal.tsx` | design 05 Pause: captcha copy, evidence filename pattern (`8f2a…-pause.png` shape), `aria-live="polite"` note, `Escape = Abort` label, Esc closes, focus trap |
| `src/components/BrokerTable.tsx` | tokenized restyle; keep `Scan` button names, `Scan complete:`/`Scan error` copy, state labels (`replace('_',' ')`, `NOT SCANNED`), badges |
| `src/components/OptOutRunner.tsx` | tokenized restyle; keep `COMPLETED` badge, `Launch Assisted Removal` / `Verify Email` copy as currently asserted |

No server-action signature changes in Slice 1 (`getVaultStatus`, `unlockVault`, `lockVault`,
`wipeAllData`, `saveProfileData`, scan/optout actions untouched). Zero PII in logs/URLs/DOM
attributes preserved; evidence filenames stay `{uuid}-{kind}.png`.

## 4. Gates (every slice commit)

1. `pnpm typecheck` 2. `pnpm test` 3. `pnpm eval` 4. `pnpm e2e`
Baseline: 188 unit / 75 eval / 17 e2e green at Gate 2 (`34d772f`). Counts may grow (new a11y tests)
but never shrink; no test deleted to go green. AGENTS.md rules (no `any`, no `@ts-ignore`, 40-line
functions, singleton `globalThis`, `force-dynamic` pages) apply as-is.

## 5. Slice 2 boundary + failing-first outline (pages 07–09 — after Slice 1 gates)

**Boundary:** `packages/core` gains the on-device account module (email + password + Argon2id +
one-time recovery key wrapping the vault master key); `apps/web` gains routes `/signup`,
`/signin`, `/profile` and rewrites Page 04/05 passphrase copy to the account model per
`SPEC-auth-design.md`. No server-side credential storage, zero egress.

Failing-first order (test written → red → implement → green):
1. `packages/core` — account vault: derive Argon2id from password → wrap/unwrap master key
   (wrong password fails, no enumeration signal — identical error/timing shape for
   unknown-email vs wrong-password).
2. Recovery key: one-time use, wraps master key, rotates; offline password reset path
   (password change re-wraps; recovery-key rotation re-wraps; both keep vault data readable).
3. Typed-confirmation Delete Local Account (exact string match before destructive call).
4. `apps/web` routes `/signup`, `/signin`, `/profile` + wiring Page 04 (Setup) / Page 05 (Unlock
   modal) to account auth; E2E lifecycle: signup → lock → signin → profile → change password →
   recovery rotation → delete account, all offline (`GHOSTLEDGER_MOCK_BROKERS`).

## 6. Out of scope (both slices)

Light mode, shadows/gradients/glassmorphism, new runtime dependencies, analytics/telemetry,
server-side account storage, live-broker traffic, edits to `brokers/` specs, any PII in
logs/filenames/git.
