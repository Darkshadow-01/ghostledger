# Tasks: `auth-design`

Spec: `docs/SPEC-auth-design.md` (approved) · Plan: `tasks/plan.md` (approved).
Ordered by dependency — **Tasks 0–1 blocked on plan approval; nothing touches
`ghostledger-design.figcraft` before it.**

> **Incident (recorded per check-3):** mid-Task-5 the FigCraft MCP session lost its
> in-memory document (empty `Untitled` tab, `auto_save` off, no recovery snapshot
> written). On-disk files were untouched (both `b062f473…`). Rebuilt Tasks 1–5 from the
> same scripts with the same node ids, checkpoint-saving after each task. First save
> passed pre-save md5 == open-time md5 (`b062f473e6613b14759cb14f7d2137ff`).

- [x] Task 0: File-safety restore + baseline
  - Acceptance: working copy restored from source of truth (`cp
    ~/Documents/ghostledger-design.figcraft /tmp/opencode/`), md5 recorded (expect
    `b062f473e6613b14759cb14f7d2137ff`), FigCraft MCP `file.open` on it, open-time md5
    logged for the pre-save check
  - Verify: md5(/tmp) == md5(~/Documents) before any edit; page inventory (01–06) matches
    the plan's baseline
  - Files: none written (log line in this file's task notes)

- [x] Task 1: Build `07 · Sign Up` (3 frames)
  - Evidence: frames `924`/`960`/`981` (ids identical pre/post session loss); screenshots
    verified F1 form, F2 unchecked→disabled, F3 checked→enabled; copy audit clean
  - Acceptance: `Sign Up · 1440` (email, password+Show/hide, rules helper, required
    privacy checkbox, trust badge row, disabled-until-valid + inline-error annotations,
    no SSO/captcha/confirm-field) + `Sign Up · Recovery Key Reveal` (key block, "save it
    now — never shown again", checkbox unchecked → Continue disabled) +
    `Sign Up · Recovery Key Confirmed` (checked → enabled); tokens/font from page 01
  - Verify: `inspect_document` a11y structure + `screenshot` per frame; copy audit (plan
    banned-string list) clean
  - Files: `ghostledger-design.figcraft` (page 07 only)

- [x] Task 2: Build `08 · Sign In` (2 frames)
  - Evidence: frames `1004`/`1027`; screenshot verified (focused email, role=alert error
    note, forgot→recovery link, offline annotation); copy audit clean
  - Acceptance: `Sign In · 1440` (email, password+Show/hide, disabled-until-valid,
    wrong-password inline-error annotation, forgot → recovery-key link, no SSO/passkey,
    no network/"check inbox" copy) + `Sign In · Use Recovery Key` (offline reset:
    recovery-key entry + new-password step, zero server affordances)
  - Verify: same as Task 1
  - Files: `ghostledger-design.figcraft` (page 08 only)

- [x] Task 3: Build `09 · User Profile` (2 frames)
  - Evidence: frames `1050`/`1152` (accH 407, Account above local data profile);
    annotations carry `aria-pressed` + typed-confirmation + focus-trap notes; screenshots
    verified both frames incl. scrim + `danger` token
  - Acceptance: `User Profile · 1440` — **Account section stacked above** local data
    profile: email read-only, Change password = **current + new** (Show/hide, no confirm
    field — plan check 1), recovery-key status + regenerate action, Delete local account;
    local profile PII masked with Reveal (`aria-pressed` annotated) +
    `User Profile · Delete Local Account` typed-confirmation modal (confirm disabled
    until typed match; focus-trap/Escape/focus-restore annotated)
  - Verify: same as Task 1; stacking order + `danger` token verified in screenshot
  - Files: `ghostledger-design.figcraft` (page 09 only)

- [x] Task 4: Revise page 04 (Setup passphrase → account creation)
  - Evidence: passphrase card `584` deleted, `account creation card` (318px, delta +148)
    in place; sections 602/615 shifted +148, frame 493 → h1488; caption 580 now
    "re-encrypted with your credentials"; screenshot verified; remaining `passphrase`
    hits (606/614) are pre-existing data-ownership copy the plan pins as unchanged
  - Acceptance: passphrase section inside `Setup & Vault · 1440` replaced by the
    account-creation section mirroring `07 · Sign Up` (email · password+Show/hide ·
    consent · trust badges · → recovery-key step); rest of frame unchanged
  - Verify: node-count diff confined to the replaced section; copy audit clean
  - Files: `ghostledger-design.figcraft` (page 04 only)

- [x] Task 5: Revise page 05 (Unlock modal → Sign In modal)
  - Evidence: frame `688` renamed `Modal · Sign In`, modal `694` retitled, Email field
    inserted (order: title · body · email · password · note · actions), Continue →
    `Sign in`, annotation updated (disabled-until-valid · Escape closes · focus restore);
    Pause (`711`, 30 nodes, maxId 740) and Wipe (`741`, 38 nodes, maxId 778) proven
    untouched (all ids ≤ baseline 922); no prototype interactions exist on page 05 →
    "prototype flow relabeled" is a verified no-op; remaining `passphrase` hits are
    inside Modal · Wipe (pinned untouched; e2e asserts `/incorrect passphrase/i`)
  - Acceptance: frame `Modal · Unlock` renamed/rewritten to `Modal · Sign In` with the
    sign-in form mirroring `08 · Sign In`; `Modal · Pause` and `Modal · Wipe` untouched;
    prototype flow relabeled
  - Verify: Pause/Wipe node counts unchanged; copy audit clean
  - Files: `ghostledger-design.figcraft` (page 05 only)

- [x] Task 6: Save + file-safety checks + untouched-page proof
  - Evidence: pre-save md5 `b062f473e6613b14759cb14f7d2137ff` == open-time (check 3
    passed); checkpoint saves after Tasks 1/2/3/5; post-save md5(/tmp) ==
    md5(~/Documents) == **`9564f6a7cea21486ec1bff052a017070`** (both recorded);
    untouched pages match baseline top-level counts (p1=70, p2=1, p3=1, p6=2; deep:
    90/182/214/145); `git status` = only `docs/**` + `tasks/**`
  - Acceptance: pre-save md5 == open-time md5 (else stop/re-open per plan check 3);
    `file.save`; copy `/tmp` → `~/Documents`; post-save md5(/tmp) == md5(~/Documents)
    both recorded; pages 01/02/03/06 node counts identical to baseline
  - Verify: md5 pair recorded in this file; `git status` still only `docs/**` + `tasks/**`
  - Files: `tasks/todo.md` (log), both `.figcraft` copies

- [x] Task 7: Final checklist + present for approval
  - Evidence (all walked with inspect/screenshot output):
    - **7-frame inventory:** `924`/`960`/`981` (07) · `1004`/`1027` (08) ·
      `1050`/`1152` (09) — page child counts 3/2/2 ✔
    - **10 rejected patterns absent:** scan of pages 07/08/09 + p04 account card + p05
      sign-in modal → only false positives (the "no SSO · no captcha" annotations
      themselves; p09 `Phone` is the spec-required masked local-data field, not
      phone-on-sign-up)
    - **Check 1:** Change password = Current + New (Show/hide), no confirm field —
      visible in `1050` screenshot
    - **Check 2:** all sub-states explicit frames (Reveal/Confirmed, Use Recovery Key,
      Delete modal); inline errors/disabled-submit are annotated callouts per plan
    - **Check 3:** open-time == pre-save `b062f473…`; post-save pair `9564f6a7…` ==
      `9564f6a7…` (both copies)
    - **git status:** only `docs/**` + `tasks/**` ✔
    - **e2e contracts:** `Scan`/`Removal Dashboard`/`Tracked Data Brokers`/`Verify
      Email`/`Launch Assisted Removal`/`Wipe All Local Data`/`Save Encrypted Profile`/
      `Continue` all still present in design; `Unlock Local Privacy Vault` lives only in
      `apps/web` (untouched) per spec §4
  - Files: `tasks/todo.md`, `tasks/plan.md` (checklist ticked)
  - Acceptance: plan's final checklist fully ticked — 7-frame inventory present, all 10
    rejected teardown patterns absent, check-1/check-2/check-3 evidence recorded
  - Verify: walk checklist items one by one with inspect/screenshot output; ask user for
    design approval
  - Files: `tasks/todo.md` (checklist), `tasks/plan.md` (if any finding needs recording)

- [ ] Task 8: (post-approval, out of this module) hand off to the separate `apps/web`
  initiative — no code until design approval is on record
