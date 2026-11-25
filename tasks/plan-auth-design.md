# Plan: `auth-design` — Account Auth Reference Design

Spec: `docs/SPEC-auth-design.md` (approved 2026-11-22) · Tasks: `tasks/todo.md`
Predecessor records: `tasks/plan-teardown.md`, `tasks/todo-teardown.md` (all 8 teardown
tasks done — kept for audit).

**Gate status:** plan + todo written → **awaiting user approval → then FigCraft edits.**
Nothing in `ghostledger-design.figcraft` or `apps/web` is touched before that approval.

## Resolved checks (the three conditions of spec approval)

### Check 1 — Confirm-password consistency: **align Change Password to `current + new`**

- Sign Up has no confirm field (Show/hide instead). User Profile → Change Password is
  therefore specified as **Current password · New password**, each with Show/hide —
  **no confirm field**.
- Rationale (recorded here so `apps/web` never re-litigates it): Show/hide removes the
  typo-detection argument for a confirm field; the current-password check already guards
  against an unauthorized change; and a forgotten/typo'd new password is recoverable via
  the recovery key — while a confirm field at sign-up was already rejected in the spec
  (teardown reject: DeleteMe/Removaly confirm fields). One rule, both screens.

### Check 2 — Explicit sub-state frames (nothing implicit for `apps/web`)

| Page | Frames |
|---|---|
| `07 · Sign Up` | `Sign Up · 1440` (main) · `Sign Up · Recovery Key Reveal` (key rendered, "I've stored it somewhere safe" **unchecked → Continue disabled**) · `Sign Up · Recovery Key Confirmed` (**checked → Continue enabled**) |
| `08 · Sign In` | `Sign In · 1440` (main) · `Sign In · Use Recovery Key` (offline reset: recovery-key entry + new-password step, **no network/"email" affordances anywhere**) |
| `09 · User Profile` | `User Profile · 1440` (Account section stacked above local data profile, Reveal toggle) · `User Profile · Delete Local Account` (typed-confirmation modal: input + destructive confirm disabled until typed match, focus-trapped, Escape closes, focus restored — annotated) |

Inline invalid/wrong-password errors and disabled-until-valid submit are shown as
**annotated states on the main frames** (callout notes, not separate frames) — the
spec requires them but they are component states, not screens.

### Check 3 — FigCraft file safety (pre-save + post-save)

Canonical file is `/tmp/opencode/ghostledger-design.figcraft`; committed-evidence copy at
`~/Documents/ghostledger-design.figcraft` (md5 `b062f473e6613b14759cb14f7d2137ff`).

1. **Step 0 (restore):** `/tmp` was wiped 2026-11-21→22 — the `/tmp` copy no longer
   exists. First action after approval: `cp ~/Documents/ghostledger-design.figcraft
   /tmp/opencode/` (byte-identical), then `file.open` it in FigCraft MCP. The Documents
   copy is the source of truth until then.
2. **Pre-save stale-session check:** record md5 of the on-disk file at `file.open` time.
   Immediately before `file.save`, re-md5 the disk file — **if it differs from the
   open-time md5, the session is stale relative to disk: stop, re-open, port any
   on-disk edits, never save over them** (session lesson: `file.save` from a session
   predating an on-disk edit silently reverts it).
3. **Post-save byte-equality check:** after `file.save`, `cp` the `/tmp` file to
   `~/Documents/` and assert `md5(/tmp) == md5(~/Documents)`; record both hashes in the
   task log. Any mismatch → re-run the copy, never hand-edit either side.

## Page / frame inventory

**New pages (appended after page 06):**

| Page | Frames |
|---|---|
| `07 · Sign Up` | 3 frames (main, Recovery Key Reveal, Recovery Key Confirmed) |
| `08 · Sign In` | 2 frames (main, Use Recovery Key) |
| `09 · User Profile` | 2 frames (main, Delete Local Account modal) |

**Revisions to existing pages:**

| Page | Change | Untouched |
|---|---|---|
| `04 · Setup & Vault` | Passphrase section inside frame `Setup & Vault · 1440` → **account creation** section (email · password+Show/hide · consent checkbox · trust badges · → recovery-key step), mirroring `07 · Sign Up` | rest of frame |
| `05 · Modals` | Frame `Modal · Unlock` → **`Modal · Sign In`** (content becomes the sign-in form mirroring `08 · Sign In`; prototype flow relabeled) | `Modal · Pause`, `Modal · Wipe` |

**Explicitly untouched:** pages `01 · Design System`, `02 · Dashboard`,
`03 · Broker Detail`, `06 · Mobile` (no mobile auth variants in scope — the capability
map names desktop screens only).

## Component / token reuse

- **Tokens:** colors (`bg/page #0B0F14`, `bg/surface #121820`, `bg/elevated #1A222D`,
  text/accent/border/danger tokens), type scale, spacing/radius — read from page
  `01 · Design System` and referenced as-is; **no new color values** unless the system
  already defines the semantic role (e.g. `danger` for Delete Account).
- **Font:** Inter only (Regular / Medium / Semi Bold / Bold — already embedded in the
  file). **No Google Fonts, no new font import, no external anything.**
- **Components:** duplicate existing input/button/badge/checkbox nodes from pages 02–04
  rather than rebuilding; new nodes only for the two genuinely new patterns (trust
  badge row, recovery-key monospace block). No emoji — inline SVG + text labels only.

## Verification (per screen, before approval request)

Run for each of pages 07/08/09 and the two revisions:

1. **`inspect_document`** — structure check: exactly one `h1` per frame, heading order
   h1→h2→h3, labeled inputs (placeholder ≠ label), visible focus indicators noted,
   `scope` on any table header, dialogs annotated focus-trap/Escape/focus-restore.
2. **`screenshot`** — visual check: ≥4.5:1 text contrast on the actual render, focus
   ring visible, layout sane at frame width, no emoji, no clipped copy.
3. **Copy audit** (read every text node in the page): banned strings =
   `inbox`, `we'll email`, `check your email`, `passphrase` (on new pages),
   `unlock` (as mechanism on new pages), emoji regex, any real PII
   (`ashutosh`, phone-number pattern, `@gmail`), any URL/CDN/font link.
   Required strings present = trust badges, password-rules helper, disabled-until-valid
   annotation, recovery-key "never shown again" microcopy, Reveal `aria-pressed` note.

## Final checklist (before asking for approval)

- [x] 3 new pages exist with the 7 frames in the inventory; pages 04 + 05 revised as
      specified; pages 01/02/03/06 byte-identical to before (node counts verified)
- [x] All 10 rejected teardown patterns absent (phone field · confirm field · SSO/passkey
      buttons · captcha widget · geo text · PII-in-URL pattern · upsell banner ·
      payment/pricing UI · emoji chrome · "email will be sent" copy)
- [x] Check-1 alignment visible: Change Password = current + new, no confirm field
- [x] Check-2 sub-states all present as explicit frames (7-frame inventory above)
- [x] Check-3 safety: open-time vs pre-save md5 matched; post-save
      `md5(/tmp) == md5(~/Documents)` recorded
- [x] `git status` shows only `docs/**` + `tasks/**` (zero files elsewhere, zero PNGs
      unignored)
- [x] Design presented for approval → only then does the separate `apps/web` initiative open
