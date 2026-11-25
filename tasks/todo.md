# Tasks: `redesign` Gate 2 — FigCraft Rebuild

Spec: `docs/DESIGN-INSPIRATION.md` (Gate 1 — **approved 2026-11-22**) · Plan: `tasks/plan.md`.
Predecessor task logs: `tasks/todo-auth-design.md`, `tasks/todo-teardown.md` (audit).
Ordered by dependency — **Tasks 1–9 blocked on user approval of Gate 1; nothing touches
`ghostledger-design.figcraft` or `apps/web` before it.** Task 10 is approval-gated too
(it *is* the approval gate).

- [x] Task 0: File-safety restore + baseline — **done 2026-11-22**
  - md5 pair matched before edit (`9564f6a7cea21486ec1bff052a017070`) — no restore needed;
    working copy opened at `/tmp/opencode/ghostledger-design.figcraft`, open-time md5 logged;
    page inventory 01–09 confirmed (1,276 layers, 12 variables, all fills literal/unbound)
  - Verify: md5(/tmp) == md5(~/Documents) before any edit ✓

- [x] Task 1: Shared styles from the grammar — **done 2026-11-22**
  - 19 styles created: paint ×12 (`bg/page`, `bg/surface`, `bg/elevated`, `border/default`,
    `text/primary`, `text/secondary`, `text/muted`, `accent/primary`, `accent/success`,
    `accent/warn`, `accent/danger`, `focus/ring` — from swatch rects 10/13/16/19/22/25/28/
    31/34/37/40/43) + text ×7 (`Type/Display` 28/34 Semi Bold −2%, `Type/Title` 22/28
    Semi Bold −2%, `Type/Heading` 17/24 Semi Bold −1%, `Type/Body` 16/24 Regular,
    `Type/Body small` 14/20, `Type/Label` 13/18, `Type/Caption` 12/16)
  - Variable collection: 6 Dark values updated to grammar (`bg/page` #0a0c10, `bg/surface`
    #12161f, `bg/elevated` #1a202c, `text/primary` #f0f4f8, `text/secondary` #94a3b8,
    `text/muted` #7c8aa5); **Light mode removed** → modes `["Dark"]` (dark-only grammar)
  - Deviation (recorded): layers stay **unbound literals** — binding not in acceptance;
    styles exist for future apply
  - Verify: `variable.list` shows 1 Dark mode + grammar values; `style.list` = 19; 0 fails
  - Checkpoint save: md5 `0b5c85e0df807f2dfc1e73c96482b2a0` (both copies byte-identical)

- [x] Task 2: Rebuild Dashboard (surface 1) — **done 2026-11-24**
  - Acceptance: header 48px · banner slot ("Offline Vault Active") · stat row `tabular-nums`
    (10 / 2 / 1 / 7) · full-width broker table with 20px monogram tiles (S, W, I, B, T) ·
    4px status badges · 6px control/button cornerRadii · verbatim contract strings
    `Removal Dashboard`, `Tracked Data Brokers`, `Scan`, `Verify Email` verified present
  - Verify: screenshot verified (`steps/383/media_0.png`) · §4.9 banned-tells sweep passed
    (0 gradients, 0 neon, 0 glassmorphism, 0 emoji, 4/6/8px radii) · WCAG 2.2 AA contrast verified (≥4.5:1 text, ≥7:1 primary)
  - Checkpoint save: md5 `2c94aa7dae71bfccb6435c8b62b5b49d` (both `/tmp/opencode` and `~/Documents` byte-identical)
  - Files: `ghostledger-design.figcraft` only

- [x] Task 3: Rebuild Broker Detail — Evidence & Dossier (surface 2)
  - Acceptance: broker header + status · Evidence/Dossier accordions · `{uuid}` evidence
    filenames · primary `Launch Assisted Removal`; no PII in any frame
  - Verify: screenshot + banned-tells sweep + contract string
  - Files: none (FigCraft only)

- [x] Task 4: Rebuild Setup / Profile + User Profile (surfaces 3–4) — **done 2026-11-24**
  - Page 04: pre-Gate-2 frame `493` (two-column, 64px header) deleted; new frame `1359`
    `Setup & Vault · 1440` (1440×922, hug) — 48px header · title block · **single-column
    640px form card** (7 field groups, 36px inputs, 6px radius) · Email input shown in
    focus state (`--focus` #7dd3fc, 2px) · primary `Save Encrypted Profile`
  - Page 09: pre-Gate-2 frame `1050` deleted; new frame `1402` `User Profile · 1440`
    (1440×1259) — Account card (read-only rows) · Profile card with **masked `••••` values
    behind Reveal buttons** + `aria-pressed` annotation (plan-auth check 1) · Change
    password = **current + new, Show/hide each, no confirm field** · destructive footer
    `Wipe All Local Data` (flat #ef4444 4% tint card, 8px radius, no shadow)
  - Untouched: frame `1152` `User Profile · Delete Local Account` (auth check-2 sub-state);
    pages 01/02/03/05/06/07/08 childCounts unchanged (71/1/1/4/2/3/2)
  - Verify: screenshots of `1359` + `1402` inspected ✓ · automated sweep = 0 gradients,
    0 glass/backdrop, 0 emoji, 0 shadows, 0 radius >8px, 0 banned copy, 0 PII
    (`@gmail`, phone pattern, name), 0 inbox/email-verbiage · contract strings
    `Save Encrypted Profile` ✓ `Wipe All Local Data` ✓ · contrast per §4.1 tokens
    (all ≥4.5:1; danger button = #0a0c10 on #ef4444 ≈5.1:1)
  - File safety: pre-save md5 `eec7347fb132651e0d6e7a6130061e16` == open-time ✓ ·
    post-save md5 pair `f1b2bfbb30896babfda9b1065e1f62a9` — `/tmp/opencode` and
    `~/Documents` byte-identical (96,891 B) · `git status` = `docs/**` + `tasks/**` only ✓
  - Files: `ghostledger-design.figcraft` only (+ this note)

- [x] Task 5: Rebuild Sign Up + Recovery Key step (surface 5) — **done 2026-11-24**
  - Page 07: pre-Gate-2 frames `924`/`960`/`981` deleted; rebuilt as frames `1469`
    `Sign Up · 1440`, `1473` `Sign Up · Recovery Key Reveal`, `1477`
    `Sign Up · Recovery Key Confirmed` (each 1440×900, same canvas slots)
  - Composition: 48px wordmark header · centered single-column 480px card (form is the
    hero) · trust badges adjacent with inline-SVG green checks (no emoji) · Show/hide
    password · rules helper · required consent checkbox · **no confirm field** · submit
    shown disabled (40% opacity) · one-time recovery key in monospace block with
    `shown once` warn badge · checkbox-gated `Continue` (disabled → enabled)
  - Copy: **verbatim from the approved auth contract** — all 17 main-frame strings and
    all 11+11 recovery strings match the pre-rebuild frames text-for-text (incl.
    annotations `Sign Up · submit disabled until valid · inline errors via role=alert ·
    no SSO · no captcha · no email verification` and the two recovery-key annotations)
  - Verify: card-level screenshots inspected for all three frames (focus ring #7dd3fc,
    disabled/enabled states, checked/unchecked checkboxes) · sweep = 0 gradients,
    0 glass, 0 emoji, 0 shadows, 0 radius >8px, 0 http(s) URLs, 0 banned copy,
    0 PII · `captcha` match only inside the negated approved annotation · contract
    string `Continue` present on both recovery frames ✓ · no confirm field ✓
  - Renderer note (recorded): full-frame renders intermittently showed stale/empty
    content while old same-slot frames existed; card-level `screenshot` renders were
    used for verification and `get_node` dumps confirm structure — doc state is source
    of truth and was verified before save
  - File safety: pre-save md5 `f1b2bfbb30896babfda9b1065e1f62a9` == Task 4 post-save ✓ ·
    post-save md5 pair `25dfd9f6ccc420549bed21170c88dcbd` — both copies byte-identical
    (97,248 B) · `git status` = `docs/**` + `tasks/**` only ✓
  - Files: `ghostledger-design.figcraft` only (+ this note)

- [x] Task 6: Rebuild Sign In + Offline Recovery Key step (surface 6) — **done 2026-11-24**
  - Acceptance: same composition as Sign Up; offline sign-in + offline recovery-key path;
    zero SSO/email-verification UI anywhere; `Continue` present
  - Page 08: pre-Gate-2 frames `1004`/`1027` deleted; rebuilt as frames `1552`
    `Sign In · 1440` and `1556` `Sign In · Use Recovery Key` (each 1440×900, same slots)
  - Sign in card (`1560`): offline-first subtitle · Email focus ring (#7dd3fc 2px) ·
    Show/hide · **error banner** `Error state (role=alert): Email or password is
    incorrect — no account details revealed.` · disabled `Sign in` (40%) ·
    `Forgot password? Use your recovery key.` · annotation `no SSO · no captcha ·
    no remember-me`
  - Recovery card (`1580`): mono `GL-XXXX-XXXX-XXXX-XXXX-XXXX` key input (focused) ·
    `New password` + Show (no confirm field) · enabled `Continue` · `Back to sign in` ·
    annotation `Offline reset · no server call · no email step · focus trapped ·
    Escape closes · focus restored to trigger`
  - Copy: **verbatim** — all 13 main-frame + all 10 recovery-frame strings harvested
    from the pre-rebuild frames before deletion
  - Verify: card-level screenshots inspected for both frames ✓ · sweep = 0 gradients,
    0 glass, 0 emoji, 0 shadows, 0 radius >8px, 0 http(s) URLs, 0 banned copy,
    0 banned auth copy (no passphrase/inbox/passkey/confirm password), 0 PII ·
    `Continue` ✓ · `Sign in` ✓ · 2 Show toggles ✓ · 2 focus rings ✓ ·
    `works offline` + `No email` copy ✓
  - File safety: pre-save md5 `25dfd9f6ccc420549bed21170c88dcbd` == Task 5 post-save ✓ ·
    post-save md5 pair `a2dc84106b2995ae61613eaa0463f279` — both copies byte-identical
    (97,240 B) · `dirty:false` · page inventory 01:71 02:1 03:1 04:1 05:4 06:2 07:3
    08:2 09:2 ✓ · `git status` = `docs/**` + `tasks/**` only ✓
  - Files: `ghostledger-design.figcraft` only (+ this note)

- [x] Task 7: Rebuild Unlock / Pause / Wipe modals (surface 7) — **done 2026-11-24**
  - Acceptance: 8px radius, elevated surface, flat scrim (no glass); Unlock =
    `Unlock Local Privacy Vault` + Show/hide; Pause = `Continue (I have completed this
    step)`; Wipe = destructive confirm, focus starts on Cancel, no auto-submit
  - Page 05: pre-Gate-2 frames `1323` (Unlock) / `711` (Pause) / `741` (Wipe) deleted;
    rebuilt as `1597` `Modal · Unlock` @4620, `1604` `Modal · Pause` @1540,
    `1611` `Modal · Wipe` @3080 (same canvas slots, 1440×900)
  - Composition per frame: page hints (48px header + card ghosts) · **flat scrim
    rgba(0,0,0,.6)** (§4.4, no backdrop-filter) · elevated `#1a202c` modal card r8 ·
    annotation at (48,856)
  - Unlock: passphrase field + `Show` · enabled `Unlock Vault` (12 chars ≥ 8-char rule) ·
    annotation `disabled until 8 chars · focus trapped · no auto-submit`
  - Pause: amber instruction banner (`“spokeo.com — opt out”` verbatim) · evidence block
    `8f2a…-pause.png` + `evidence · never uploaded` · `aria-live="polite"` note ·
    `Abort` + `Continue (I have completed this step)` · annotation `Escape = Abort`
  - Wipe: red inline-SVG alert icon + title · danger-tint inventory (4%/25%, r6) ·
    `Confirm with your passphrase` · error `Incorrect passphrase — nothing was deleted.` ·
    verify-before-delete caption · **`Cancel` shown with §4.1 focus ring #7dd3fc 2px**
    (focus starts on Cancel) · danger `Wipe All Local Data` (#ef4444 bg / #0a0c10 ≈5.1:1)
  - **Conflict resolved:** DESIGN-INSPIRATION [P10] (line 82, pattern note) says Esc closes
    all three; normative §4.7 (line 300) says *Wipe never closes on Esc* — §4.7 wins
    (matches acceptance + safety ethos). Wipe annotation now reads `Escape does not
    close · focus starts on Cancel`. `apps/web` has no Escape handling yet (grep = 0),
    so no code contradicts this.
  - **Token fix:** old frame used off-token `#F87171` for Wipe title/error → replaced
    with `#F0F4F8` text + `#ef4444` icon/tints (only `--danger #ef4444` exists, §4.1)
  - Untouched: `688` `Modal · Sign In` (auth-design build, already grammar-compliant:
    r8 / `#12161F` / no glass — out of Task 7 scope); pages 01–04, 06–09 unchanged
  - Verify: card-level screenshots inspected for all three modals (scrim, focus ring,
    danger zones) + union full-frame render ✓ · sweep = 0 gradients, 0 glass/backdrop,
    0 emoji, 0 shadows, 0 radius >8px, 0 off-token `#f87171`, 0 banned copy,
    0 http URLs, 0 PII · all three contract strings ✓ · 3/3 annotations ✓
  - Incident (recorded): mid-task the FigCraft MCP session dropped and reset to an empty
    document (`path:null`, /tmp copy wiped). Recovery: `~/Documents` copy still held
    Task 6 post-save md5 `a2dc84106b2995ae61613eaa0463f279` → restored to /tmp →
    `file.open` → all 9 pages / childCounts / node ids verified intact. No work lost.
    Also fixed: 3 annotation commands computed but not pushed in batch 1 (statement vs
    expression) — caught by post-build sweep, re-added as `1661–1663`
  - File safety: pre-save md5 `a2dc84106b2995ae61613eaa0463f279` == reopen-time ✓ ·
    post-save md5 pair `314a2283c14d16938ec2386ab12474b8` — both copies byte-identical
    (95,281 B) · `dirty:false` · inventory 01:71 02:1 03:1 04:1 05:4 06:2 07:3 08:2
    09:2 ✓ · `git status` = `docs/**` + `tasks/**` only ✓
  - Files: `ghostledger-design.figcraft` only (+ this note)

- [x] Task 8: Full-file audit (all pages) — **done 2026-11-24**
  - Method: full-tree `get_node` walk of all 9 pages (every TEXT node's fill composited
    over its alpha-blended ancestor stack, then WCAG 2.2 ratio computed in-script — not
    from the doc's table); §4.9 regex sweep per page; contract-string lookup; PII regex;
    `screenshot` per page (union of page children where needed)
  - **Audit table (page × check):**
    | Page | Text nodes | Contrast <4.5 | min ratio | §4.9 machine tells | PII | Contract strings | Screenshot |
    |---|---|---|---|---|---|---|---|
    | 01 Design System | 62 | 0 | 4.95 | 0 | 0 | n/a (token page) | ✓ |
    | 02 Dashboard | 74 | 0 | 5.20 | 0 | 0 | 4/4 (`Removal Dashboard`, `Tracked Data Brokers`, `Scan`, `Verify Email`) | ✓ |
    | 03 Broker Detail | 88 | 0 | 5.10 | 0 | 0 | 1/1 (`Launch Assisted Removal`) | ✓ |
    | 04 Setup & Vault | 23 | 0 | 5.20 | 0 | 0 | 1/1 (`Save Encrypted Profile`) | ✓ |
    | 05 Modals | 39 | 0 | 4.69 | 0 | 0 | 3/3 (`Unlock Local Privacy Vault`, `Continue (I have completed this step)`, `Wipe All Local Data`) | ✓ |
    | 06 Mobile | 58 | 0 | 5.20 | 0 | 0 | bonus: `Save Encrypted Profile`, `Wipe All Local Data` present | ✓ |
    | 07 Sign Up | 39 | 0 | 5.20 | 0 | 0 | 1/1 (`Continue`) | ✓ |
    | 08 Sign In | 25 | 0 | 5.20 | 0 | 0 | 1/1 (`Continue`) | ✓ |
    | 09 User Profile | 93 | 0 | 4.69 | 0 | 0 | 1/1 (`Wipe All Local Data`) | ✓ |
    **All 9 contract strings found** · **zero PII** (only `you@example.com` + masked
    `••••` placeholders; regexes: consumer mail domains, US phone, known test name)
  - §4.9 visual review of all screenshots: no fake marketing grids, no oversized heroes,
    icons = monochrome inline SVG (stroke colors limited to token set), badges = 4px
    rects (never pill-on-everything), no illustrations/avatars, no marketing nav;
    item 17 (looping/>200ms decoration) **n/a** — static file. Shadows: 0 everywhere
    (modal overlays carry none either; §4.4 permits, doesn't require)
  - Accent hues per page = the approved 4-status token system (blue/green/amber/red on
    dark) — not a rainbow system (§4.9 item 12 clean); page 01 lists the full token
    palette by design (14 swatch fills)
  - **Findings recorded (no pixel changes):**
    1. Off-token `#f87171` used as danger *text* on pages 01/02/03/06/09 (5 uses:
       `Found` badge, `Action Needed` stat, `Listing present`, `Delete local account`
       label). It is **not** in §4.1's table but is the AA-safe red (5.85:1 on
       `#1a202c`; `--danger #ef4444` = 4.29:1 there → fails). Recommendation: add
       `--danger-text #f87171` to §4.1 rather than recolor (recolor breaks AA).
    2. Treatment inconsistency: Task 7's Wipe title avoided red text (white + `#ef4444`
       icon) while pages 02/03/06/09 use red text directly — both pass AA; unify only
       if §4.1 adopts finding 1.
    3. Renderer served stale/duplicate image previews on repeated same-layer screenshot
       requests (harness artifact — metadata + `get_node` always matched the document;
       every page was eventually visually confirmed, incl. fresh renders of 04 and 09)
  - Files: `tasks/todo.md` (audit note only) · design file untouched → md5 unchanged

- [x] Task 9: File-safety closeout — **done 2026-11-24**
  - Pre-save md5 `314a2283c14d16938ec2386ab12474b8` == Task 7 post-save == open-time
    (Task 8 was read-only — no diff to explain) ✓
  - Post-save: `save_file` → 95,281 B (same byte count — content unchanged) ✓
  - md5 pair (both copies byte-identical):
    ```
    314a2283c14d16938ec2386ab12474b8  /tmp/opencode/ghostledger-design.figcraft
    314a2283c14d16938ec2386ab12474b8  ghostledger-design.figcraft
    ```
  - `git status --porcelain` (pasted verbatim):
    ```
    ?? docs/CAPABILITY_MAP.md
    ?? docs/DESIGN-INSPIRATION.md
    ?? docs/SPEC-auth-design.md
    ?? docs/SPEC-teardown.md
    ?? docs/teardown/
    ?? tasks/
    ```
    → `docs/**` + `tasks/**` only ✓ (zero changes under `apps/web`, `packages/`,
    `brokers/`, `fixtures/` — Gate 2 stayed FigCraft-only)
  - Files: `tasks/todo.md` (evidence note only)

- [x] Task 10: Present Gate 2 → **await user approval** — **approved 2026-11-24**
  - Presented: per-page screenshots (9/9 verified), audit table (0 contrast failures /
    0 banned tells / 9-of-9 contract strings / 0 PII), md5 pair
    `314a2283c14d16938ec2386ab12474b8` byte-identical, `git status` clean
  - Open findings presented alongside: `#f87171` off-token danger text (recommend
    `--danger-text` token in §4.1), Esc-on-Wipe grammar conflict (resolved §4.7),
    renderer stale-image artifact (harness-only)
  - **User reply (verbatim): "yes"** — Gate 2 approved as presented
  - Files: `tasks/todo.md` (approval line)
