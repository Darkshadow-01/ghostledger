# Tasks: `web-implementation`

Plan: `tasks/plan-web-implementation.md` (written → **awaiting user approval**).
Design: `ghostledger-design.figcraft` md5 `314a2283c14d16938ec2386ab12474b8` · Grammar: `docs/DESIGN-INSPIRATION.md` §4 · Auth spec: `docs/SPEC-auth-design.md`.
Ordered by dependency — **Tasks 0–1 blocked on plan approval; nothing touches
`apps/web/` or `packages/` before it.**

## Slice 1 — Pages 01–06 (`apps/web` only)

- [x] Task 0: Plan approval + baseline
  - Acceptance: user approves `tasks/plan-web-implementation.md`; baseline recorded
    (HEAD `34d772f`, 188 unit / 75 eval / 17 e2e green)
  - Verify: `pnpm typecheck && pnpm test && pnpm eval && pnpm e2e` all green before first edit
  - Files: none
  - Done: 2026-11-25 — all 4 gates green at `34d772f` (typecheck 4/4 tasks, test 7/7,
    eval 4/4, e2e 17/17); only `docs/**`+`tasks/**` uncommitted

- [x] Task 1: Token sheet in `globals.css`
  - Acceptance: exact §1 tokens live (incl. `--danger-text: #f87171`, `--text-muted: #7c8aa5`),
    old token names gone, utility classes added
  - Verify: typecheck green; grep shows zero `--bg-primary|--accent-blue|--accent-green|--accent-amber|--accent-red|--border-color|--bg-surface-elevated` refs left
  - Files: `src/app/globals.css`
  - Done: 2026-11-25 — new `:root` (15 tokens), `.hairline` + `.modal-scrim` added; all 8
    consumer files renamed via sed (zero old refs); 4 danger-text usages converted per §4.1;
    `pnpm typecheck --force` 4/4 green

- [x] Task 2: App Shell (`layout.tsx`)
  - Acceptance: `Lock Vault` button wired to existing `lockVault()`, `Ledger verified (N)` badge
    (`data-testid="ledger-badge"`) kept, nav + status per design 01, zero emoji
  - Verify: `pnpm test`, `pnpm e2e` green (layout copy contracts intact)
  - Files: `src/app/layout.tsx`
  - Done: 2026-11-25 — header rebuilt (64px, inline SVG shield, design trust chip
    "Local Encrypted Vault • Zero Server Egress", form-action `Lock Vault` → `lockVault()`,
    status dot + Locked/Unlocked). Notes: ledger badge **stays in BrokerTable** (design header
    shows it too, but a second `data-testid` would break strict-mode e2e); nav kept
    `Profile & Vault` per plan (design instances say "Setup & Vault"); button `Lock Vault` per
    requirement/plan (design instances say "Lock Now"). typecheck --force 4/4, test 7/7, e2e green.
  - Gate note: turbo `typecheck` cache hashes stale after edits — run `pnpm typecheck --force`.

- [x] Task 3: Dashboard (page 02)
  - Acceptance: KPI strip + filter pills restyled to tokens, export warning copy exact,
    `Removal Dashboard` h1, `⚙️` → inline SVG, `due-filter`/`recheck-due-badge` testids kept
  - Verify: `pnpm e2e` lifecycle green
  - Files: `src/app/page.tsx`
  - Done: 2026-11-25 — 4-KPI strip (Total/Action Needed/Due for Recheck/Confirmed Removed,
    design colors), h1 28px, Edit Profile emoji removed, Export = accent-outline per design;
    card head/toolbar/footer moved into `BrokerTable` (page.tsx is a server component —
    filter state must live in the client component; both files are in the plan's file map);
    pill toolbar (All/Due/Action/In Flight/Confirmed, `.pill` CSS, single-select, urgency
    sort), `due-filter` = label wrapping the one checkbox (design node `due-filter checkbox`
    shows a checkbox square in the Due pill — contract-compatible), footer = ledger badge
    (testid, design footer copy) + "Evidence retained on disk · never uploaded".
    Deviations: search box skipped (not in plan acceptance); pills render inside the card
    rather than a separate toolbar row (server/client split). Gates: typecheck --force 4/4,
    test 7/7 (188), e2e 17/17.

- [x] Task 4: Setup & Vault (page 04) + ProfileForm rework
  - Acceptance: first-run passphrase block per design, PII inputs masked by default behind
    `Reveal` (`aria-pressed`), all input ids + `Save Encrypted Profile` + save copy kept
  - Verify: harness `completeProfileSetup` green unchanged
  - Files: `src/app/setup/page.tsx`, `src/components/ProfileForm.tsx`
  - Done: 2026-11-25 — setup h1 → "Setup & Vault" + design subtitle/masked-note copy;
    ProfileForm single-column "Personal identity" per design04 (design labels/placeholders,
    email helper, save meta), all 9 PII inputs masked (`type=password` → text on Reveal,
    email keeps `type=email` when revealed), Reveal = `.pill` button `aria-pressed`;
    status banner tokenized; ⚠️ removed from Wipe button (label exact for e2e);
    native wipe dialogs kept until Task 7. Kept middle/zip inputs (not in design — dropping
    them would silently null stored fields on save). Labels changed but ids unchanged
    (harness fills by id). Gates: typecheck --force 4/4, test 7/7, e2e 17/17.

- [x] Task 5: Broker Detail (page 03) + evidence page
  - Acceptance: pre-flight checklist 5/5, masked profile URL `••••••••`, state timeline,
    `#profileUrl`/`span.badge` intact; evidence page token cleanup only
  - Verify: `pnpm e2e` green
  - Files: `src/app/broker/[id]/page.tsx`, `src/app/evidence/[id]/page.tsx`
  - Done: 2026-11-25 — breadcrumb "All brokers", h1 28px + plain-text state/due/type chips,
    meta line (url_base · first seen · last scanned N days ago · cadence), pre-flight card
    (5 real checks: profile N/8, passphrase, Playwright isolation, evidence dir, spec
    steps — static items carry a `shortcut:` comment; the real gate is core `runPreFlight`),
    Assisted Removal section (page-level heading + design copy), state timeline derived from
    record timestamps (entries only when data exists), vault record card (dropped design's
    "Notice sent" row — no such data exists; added honest "Recheck due"), dossier emoji ⬇
    removed, statutory notice tokenized (kept `statutory-notice` testid + full notice pre).
    OptOutRunner: h3/desc moved to page level (design), `#profileUrl` masked
    (`type=password` → url on Reveal, `aria-pressed` Reveal pill), design placeholder
    (replaced `John-Smith` sample — PII-shaped), 🚀 removed, error box tokenized.
    Evidence page: ← removed (zero-emoji list). Two-col `.broker-layout` grid + ≤900px
    collapse. Gates: typecheck --force 4/4, test 7/7, e2e 17/17.

- [x] Task 6: Modals (page 05)
  - Acceptance: `WipeModal` new (Escape never closes, focus starts on Cancel, wrong-passphrase
    copy, `Wipe All Local Data` label); `VaultUnlockModal` + `PauseModal` per §4.7 (Esc closes,
    focus trap + restore, `Unlock Local Privacy Vault` copy kept, Show toggle, 8-char gate)
  - Verify: typecheck + unit green
  - Files: `src/components/WipeModal.tsx` (new), `VaultUnlockModal.tsx`, `PauseModal.tsx`
  - Done: 2026-11-25 — design 05 values read from FigCraft (modal fill `#1a202c` = `--bg-elevated`,
    instruction `#f59e0b`@8% tint, inventory/error `#ef4444`@4% fill + 25% stroke, Cancel outlined
    `#7dd3fc`, scrim flat via `.modal-scrim` — blur/shadows dropped per zero-glass rule).
    New `useModalFocus(onEscape?, initialFocus?)` hook: Tab trap, Escape dispatch (omitted =
    ignored → Wipe never closes), restore-on-unmount (skips body/detached targets), initial focus
    after restore capture so the trigger stays the restore target.
    `WipeModal`: inventory from new `getWipeInventory()` server action (loading/unavailable
    states), passphrase-confirm field, design wrong-passphrase copy mapped from core's
    VaultAuthError message, Cancel first + initial focus, no `<form>` so Enter cannot trigger the
    wipe (§4.7 explicit label), `data-testid="wipe-confirm"` added (scoped e2e click —
    unscoped `/Wipe All Local Data/` would strict-match trigger + destructive).
    `VaultUnlockModal`: Show/Hide toggle inside input (`aria-pressed`), 8-char disabled gate +
    `aria-disabled`, Esc closes → dismissed state renders §4.8 "Vault locked" empty state with
    reopen (design shows no behind-layer for an escaped unlock — deviation), focus restore to
    `Lock Vault` trigger.
    `PauseModal`: sentence-case titles per reason (design), captcha copy verbatim, amber
    instruction box `role="status" aria-live="polite"`, evidence filename `8f2a…-pause.png`
    shape + "evidence · never uploaded", design aria-live note line, Abort/Continue buttons
    (accent, not green), Esc = Abort → closes run+modal (design annotation; satisfies §4.7).
    Dropped badge row/"Headed Browser Gate"/h3 — e2e `getByText('CAPTCHA REQUIRED')` still
    resolves (case-insensitive substring). CSS: `.modal-card`, `.input-affix*`, `.btn:disabled`
    (§4.7 40% + not-allowed), `.modal-scrim` padding/max-height.
    Note: `useModalFocus` return annotation removed — `next build`'s checker rejected
    `RefObject<HTMLDivElement | null>`; inference matches both type resolutions.
    Gates: typecheck --force 4/4, test 7/7 (incl. next build), e2e 17/17.

- [x] Task 7: Native-dialog removal + E2E migration
  - Acceptance: `confirm()`/`prompt()` wipe gone from ProfileForm; lifecycle wipe polls replaced
    with in-app assertions (`Incorrect passphrase — nothing was deleted.`, dashboard re-render
    on success); harness dialog hooks retained but wipe no longer uses them
  - Verify: `pnpm e2e` fully green
  - Files: `src/components/ProfileForm.tsx`, `e2e/lifecycle.e2e.test.ts`, `e2e/harness.ts`
  - Done: 2026-11-25 — ProfileForm `handleWipe` (confirm/prompt/alert) deleted → `wipeOpen`
    state renders `WipeModal` (`onCancel` closes, `onWiped` = `router.push('/')` + refresh);
    `wipeAllData` import moved to WipeModal. Grep confirms zero `confirm/prompt/alert(` left
    in `src`. lifecycle wipe test migrated: Cancel path (modal closes, `vault.db` intact,
    `dialogMessages` empty) → wrong passphrase (`#wipePassphrase` fill + `wipe-confirm` testid
    click → visible `Incorrect passphrase — nothing was deleted.` + fs intact + dashboard still
    renders) → correct passphrase (unlock heading + empty vaultDir + `dialogMessages === []`
    proving wipe never opens a native dialog). `setPromptReply` retained but now unused in
    harness (acceptance: hooks retained). `wipe-confirm` testid added because unscoped
    `/Wipe All Local Data/` strict-matches trigger + destructive button while modal is open.
    Gates: typecheck --force 4/4, test 7/7 (incl. next build), e2e 17/17.

- [x] Task 8: New a11y/keyboard E2E checks
  - Acceptance: 7 checks from §2 of plan implemented (PII masked/Reveal, Lock Vault, Esc
    behaviors incl. Wipe-does-not-close, Wipe focus on Cancel, focus trap/restore,
    `Cache-Control: no-store` + export warning, zero external requests + zero PII console)
  - Verify: `pnpm e2e` green; test count ≥ 17 + new
  - Files: `e2e/*.e2e.test.ts` (new `a11y.e2e.test.ts` or extended lifecycle)
  - Done: 2026-11-25 — new `e2e/a11y.e2e.test.ts` (5 tests) + 1 zero-egress test appended
    to lifecycle (23 e2e total, was 17):
    (1) Setup masks name/email (`type=password`, innerText contains no fixture PII),
    Reveal toggles `aria-pressed` + email returns to `type=email`;
    (2) Broker Detail masks `#profileUrl` the same way (Reveal → `type=url`, hide → password);
    (3) Pause modal closes on Escape (Esc = Abort, run stops — required fix:
    `OptOutRunner` now clears `pauseData` on abort, otherwise the gate stayed open);
    (4) Wipe modal survives Escape with focus on Cancel + `vault.db` intact;
    (5) Lock → unlock dialog: initial focus on `#passphrase`, Tab cycles inside the modal
    (`.modal-scrim` ancestor), Esc → "Vault locked" empty state, focus restored to the
    header trigger (`/^(Lock|Unlock) Vault$/` — label flips once locked);
    (6) check 6 (`no-store` + `/unencrypted/i` export warning) already asserted in
    lifecycle — left there;
    (7) harness `Ui.externalHosts` records unique hostnames of every http(s) request;
    lifecycle asserts `[]` for the whole run (zero egress), PII console gate unchanged.
    **Deviation/fix:** header `Lock Vault` was a plain `<form action={lockVault}>` — the
    action ran (server log + reload showed Locked) but Next's flight response carried only
    the return value with no re-rendered tree, so the UI never flipped. Replaced with client
    `LockVaultButton.tsx` (call action + `router.refresh()` — the same pattern the unlock
    modal uses). Debug instrumentation added during diagnosis was removed after the fix.
    Gates: typecheck --force 4/4, test 7/7 (incl. next build), e2e 23/23.

- [x] Task 9: BrokerTable + OptOutRunner restyle
  - Acceptance: tokenized, zero emoji, all asserted copy/badges (`Scan`, `Scan complete:`,
    `COMPLETED`, state labels) byte-identical
  - Verify: `pnpm e2e` stalled + lifecycle green
  - Files: `src/components/BrokerTable.tsx`, `src/components/OptOutRunner.tsx`
  - Done: 2026-11-25 — BrokerTable: status banner `#1e293b`/`#334155` → `--bg-elevated`/
    `--border`; type chip `#1e293b`/`#94a3b8` → `--bg-elevated`/`--text-secondary`;
    `📸 View Evidence` → inline SVG camera (aria-hidden) + "View Evidence" (e2e regex
    `/View Evidence/` unaffected). WipeModal Cancel outline `#7dd3fc` → `var(--accent-soft)`
    (same value, tokenized for the Task 10 hex audit). OptOutRunner already tokenized —
    its only Task 9 gap was the abort-close fix landed in Task 8. All asserted copy
    byte-identical. Post-edit grep: zero emoji in `src/`, zero hex outside the token sheet,
    zero shadows/gradients. Gates: typecheck --force 4/4, test 7/7, e2e 23/23.

- [x] Task 10: Slice 1 closeout — all 4 gates + zero-egress audit
  - Acceptance: `pnpm typecheck && pnpm test && pnpm eval && pnpm e2e` all green; grep audit —
    zero emoji, zero shadows/gradients, zero external origins in `src/`, zero PII in logs/attrs;
    diff touches only `apps/web/**`
  - Verify: `git status` shows no `packages/` or `brokers/` changes
  - Files: none (audit only)
  - Done: 2026-11-25 —
    Gates: `pnpm typecheck --force` 4/4 · `pnpm test` 7/7 (188 unit + next build) ·
    `pnpm eval` 4/4 (75 eval) · `pnpm e2e` 4/4 (23 e2e). All green, no test deleted
    (counts grew from 17 → 23 e2e via Task 8).
    Grep audit: zero emoji in `src/` (only `→` arrows in comments) · zero
    box-shadow/linear-gradient/backdrop-filter · zero external origins (only fetch is
    relative `/api/ledger`; sole http literal is the masked `profileUrl` placeholder hint,
    never requested) · zero `console.*` calls in `src/` at all, so zero PII in logs by
    construction; PII stays in `type=password` inputs (asserted by a11y suite).
    Runtime zero-egress proven in e2e: `externalHosts === []` over the whole lifecycle.
    Diff: all tracked modifications under `apps/web/**`; only untracked `docs/`+`tasks/`
    planning files exist outside it — no `packages/` or `brokers/` changes.

## Slice 2 — Pages 07–09 (`packages/core` + `apps/web`) — starts only after Slice 1 Task 10

- [x] Task 11: Failing-first core account tests
  - Acceptance: tests written first and red for: Argon2id wrap/unwrap of vault master key,
    wrong-password failure, no account enumeration (identical error shape), offline password
    change re-wrap, recovery-key one-time use + rotation re-wrap, typed-confirmation
    Delete Local Account
  - Verify: `pnpm test` shows these failing (red), nothing else broken
  - Files: `packages/core` tests (+ spec module skeleton)
  - Done: 2026-11-25 — `src/__tests__/account.test.ts` (13 tests) written first against
    skeleton `src/account.ts` (error classes final, methods throw `not implemented`).
    Coverage: signUp wrap + no-plaintext-password-on-disk + recovery-key format
    (`8-8-8-8` base64url); input validation writes nothing; no account clobber; **guard —
    signUp refuses an unconverted vault (vault.db without account.json) so migration can't
    silently orphan an encrypted vault**; signIn returns identical master key hex across
    cycles; **no enumeration — unknown email vs wrong password vs no-account all throw
    `AccountAuthError` with byte-identical message, and unknown email still pays ≥20ms for
    a full Argon2id derivation (no timing oracle)**; changePassword re-wrap keeps master key
    identity (= vault data readable) + old password dead; wrong current changes nothing;
    recovery one-time use (unlock + password reset + rotation, old key dead, wrong-email
    same error shape); rotateRecoveryKey invalidates old key, keeps password; deleteAccount
    exact `DELETE` only (`'delete'`, `'DELETE '`, `''` → `AccountConfirmationError`, files
    intact) → exact match removes account + vault.
    Design source: typed confirmation is `DELETE` (read from FigCraft page 09 frame 1152,
    read-only session — never saved). Gates: typecheck --force 4/4 (skeleton compiles);
    core tests **13 failed | 99 passed** — required red, nothing else broken.

- [x] Task 12: Core account module green
  - Acceptance: all Task 11 tests green; zero egress (no network imports), no `any`, no `@ts-ignore`
  - Verify: `pnpm test && pnpm typecheck`
  - Files: `packages/core` (account/auth module)
  - Done: 2026-11-25 — `src/account.ts` implemented: random 32-byte master key wrapped
    twice in `account.json` (Argon2id m=65536/t=3/p=4 → AES-256-GCM iv|tag|ct hex) — under
    password and under one-time recovery key. Password change / recover / rotation only
    re-wrap (master key identity preserved ⇒ vault data readable, asserted). All auth
    failures → single `AccountAuthError` fixed message; unknown-email and no-account paths
    still run a full derivation (fixed dummy salt) — no timing oracle. `deleteAccount`
    exact `DELETE` gate before any fs touch, then removes vaultDir. File mode 0600, filename
    `account.json` (zero PII).
    **Deviation:** `argon2@0.41` has no sync API (`hashSync` removed) — module is async
    throughout; Task 11 tests adapted mechanically to `await` (every assertion preserved,
    none dropped). Guard kept: signUp refuses an unconverted vault.
    Audits: no `any` / no `@ts-ignore` / no network imports (grep clean). Gates:
    typecheck --force 4/4 · `pnpm test` 7/7 — core 112 passed (99 + 13 account).

- [x] Task 13: Routes `/signup`, `/signin`, `/profile` + Page 04/05 wiring
  - Acceptance: routes live per `SPEC-auth-design.md`, Setup/Unlock modal copy migrated to
    account model, old passphrase copy gone where spec says so
  - Verify: typecheck + unit green
  - Files: `src/app/signup|signin|profile/**`, `ProfileForm.tsx`, `VaultUnlockModal.tsx`
  - Done: core adds `verifyPassword()` (single-account verify → master key, no enumeration)
    + `getEmail()`; `account.ts` exported from core index. Web adds
    `lib/account-store.ts` (globalThis singleton), `actions/account.ts`
    (status/setup/signup/signin/unlock/recover/change-password/rotate/delete),
    `components/{RecoveryKeyPanel,AccountSection,DeleteAccountDialog}.tsx`, routes
    `signup|signin|profile`, nav links (Profile, Sign in). Setup save = one branching
    action (account → signIn+master-key; legacy vault → passphrase; neither → signUp).
    Unlock modal keeps heading/id `passphrase`/Esc/focus-trap contracts; copy migrated to
    password model + signin/recovery links. Wipe branches account (verify → delete) vs
    legacy; error regex now maps `password` too. ProfileForm isLocked block → account
    creation (12-char gate), recovery-key step after first save.
  - **Deviations:** (1) recovery key realigned to design `GL-XXXX-XXXX-XXXX-XXXX-XXXX`
    (was 8-8-8-8 base64url) — unambiguous alphabet, case-insensitive retypes accepted;
    Task 11/12 test regex updated. (2) change-password follows approved design (current +
    new only, no confirm field). (3) Page 04/05 copy: passphrase wording replaced with
    password/account wording; `#passphrase` id, `Save Encrypted Profile`, success copy and
    unlock heading kept as e2e contracts.
  - Gates: typecheck --force 4/4 · `pnpm test` 7/7 (core 113 incl. verifyPassword, evals 75,
    web 2, `next build` with all 3 new routes) · `pnpm e2e` 4/4 — 23/23 green, zero churn.

- [x] Task 14: E2E account lifecycle
  - Acceptance: signup → lock → signin → profile → change password → recovery rotation →
    delete account, offline (mock brokers), zero PII in console/server logs
  - Verify: all 4 gates green; counts ≥ Slice 1 closeout
  - Files: `e2e/*.e2e.test.ts`
  - Done: new `e2e/account.e2e.test.ts` (9 tests, shared harness/temp-vault/mock/server
    pattern): sign-up + one-time recovery key (`GL-…` regex, `account.json` contains no
    plaintext password, `vault.db` created) → lock + dialog unlock with wrong/right
    password → sign-in wrong-password rejection (alert never contains the email) →
    masked email + Reveal `aria-pressed` → password change (old stops working) →
    recovery-key rotation (old key rejected, new key resets password, offline) →
    typed-`DELETE` account removal (Escape closes, files gone) → sign-in fails after
    deletion → `externalHosts === []` (zero egress). `assertNoPii` over browser console
    + server logs in `afterAll`.
  - **Fixes found by the suite:** recovery-panel `Continue` is gated on the "I've stored
    it" checkbox (test now checks it); Playwright gotcha `locator.fill(sel, val)` fills
    the locator itself — used `dialog.locator('#passphrase').fill(...)`; `Lock Vault`
    needs `exact: true` (substring-matches `Unlock Vault`).
  - Gates: typecheck --force 4/4 · `pnpm test` 7/7 (unit 202 = core 113 + runner 12 +
    evals 75 + web 2, `next build`) · `pnpm eval` 4/4 (75) · `pnpm e2e` 4/4 —
    32/32 (23 baseline + 9 new, none deleted).

- [x] Task 15: Slice 2 closeout — all 4 gates + privacy audit
  - Acceptance: 4 gates green; zero server-side credential storage; zero egress; zero PII
  - Verify: `git status`, grep audits
  - Files: none (audit only)
  - Gates (run after Task 14, no code edits since): typecheck --force 4/4 · `pnpm test`
    7/7 (unit 202 + `next build`) · `pnpm eval` 4/4 (75) · `pnpm e2e` 4/4 (32/32).
  - Audits: zero server-side credential storage — the only write path is
    `account.json` (mode 0600, Argon2id-wrapped keys; plaintext password asserted
    absent by e2e + unit), no `localStorage`/`sessionStorage`/`cookie`/`indexedDB`;
    zero egress — no non-localhost `fetch`/`https://` in `src` (only same-origin
    `/api/ledger` + a masked display placeholder), e2e `externalHosts === []`;
    zero PII — 0 `console.*`, 0 PII in `data-*`/`alt` attributes, no error message
    interpolates profile fields (only the constant `MIN_PASSWORD_LENGTH`),
    evidence filenames stay `{uuid}-kind`, nothing committed (HEAD `34d772f`,
    working tree only) so no PII in git history; zero new deps (no `package.json`
    diff); 0 `any`/`@ts-ignore`; wipe verifies credentials before touching files
    (account branch: `verifyPassword` → delete; legacy: `VaultAuthError` first).
  - Scope: `apps/web/**`, `packages/core/src/{account,account.test,index,vault}`,
    `docs/`, `tasks/` — no edits to `runner`/`evals`/`brokers/`; `graphify-out/`
    gitignored (`.gitignore:32`).
