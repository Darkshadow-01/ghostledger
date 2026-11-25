# Plan: `redesign` — Unified Web App Redesign (Gate 1 → Gate 2)

Spec: `docs/DESIGN-INSPIRATION.md` (Gate 1 deliverable — **approved 2026-11-22**)
Tasks: `tasks/todo.md`
Predecessor records (kept for audit): `tasks/plan-auth-design.md`,
`tasks/todo-auth-design.md`, `tasks/plan-teardown.md`, `tasks/todo-teardown.md`.

**Gate status:** Gate 1 **approved by user ("go", 2026-11-22)** → Gate 2 (FigCraft
rebuild) in progress per `tasks/todo.md`. `apps/web` remains untouched — implementation
is a later, separately-approved gate.

## Why this supersedes `auth-design`

- The auth-design build (Tasks 0–7, post-save md5 `9564f6a7cea21486ec1bff052a017070`)
  delivered the auth frames and stays the **approved auth contract**
  (`docs/SPEC-auth-design.md`): 5 resolved decisions, screen inventory, banned copy.
- The redesign keeps every one of those decisions and every e2e contract string, but
  re-builds **all** frames under one grammar — Apple-grade clarity, Emil-level craft,
  zero AI UI clichés (`docs/DESIGN-INSPIRATION.md` §4).

## Gate 1 — delivered by this change

1. Skill stack loaded (7 active): `break-ui`, `apple-design`, `emil-design-eng`,
   `frontend-ui-engineering`, `impeccable`, `ui-ux-pro-max`, `design-taste-frontend`.
2. Curated reference pass over 11 sources with an **honest access record**
   (9 accessible — 7 fully/2 partial; 2 blocked; Typewolf paywalls not read).
3. **58 curated pattern notes** ([P1]–[P58]), each traced to a fetched page and filtered
   for GhostLedger — applied *or explicitly rejected with reason*.
4. **Design Grammar** (§4): exact color tokens + measured contrast ratios (one token
   bumped `#64748b` → `#7c8aa5` to clear 4.5:1), 7-step type scale with tracking and
   `tabular-nums` rules, 4px spacing grid, 3-value radius + elevation law, icon law,
   150ms motion budget, focus/copy rules, and the 17-item banned-tells checklist.
5. **Screen plan** (§5): 7 surfaces mapped onto pages 01–09 with their contract strings.
6. Scope proof: this change writes only `docs/DESIGN-INSPIRATION.md`, `tasks/plan.md`,
   `tasks/todo.md` (+ the two predecessor renames inside `tasks/`) — `git status` stays
   `docs/**` + `tasks/**`.

## Gate 2 — FigCraft rebuild (ordered in `tasks/todo.md`, blocked on approval)

File-safety baseline (restore working copy, md5 pair, open) → shared paint/text styles
from the grammar → per-surface rebuilds (Dashboard first: it sets the chrome) →
WCAG 2.2 AA + banned-tells + contract-string audit with per-page screenshots →
checkpoint save + md5 byte-identity + git-scope check → present screenshots.

## Preserved contracts (must survive Gate 2)

- **e2e strings** (owners in `DESIGN-INSPIRATION.md` §4.8): `Removal Dashboard`,
  `Tracked Data Brokers`, `Scan`, `Verify Email`, `Launch Assisted Removal`,
  `Unlock Local Privacy Vault`, `Continue (I have completed this step)`,
  `Wipe All Local Data`, `Save Encrypted Profile` + all testids.
- **Auth decisions** (SPEC-auth-design): on-device email+password, offline sign-in,
  zero SSO/email-verification, one-time recovery key with explicit confirm,
  zero pricing/tiers, stacked User Profile with masked PII behind Reveal.
- **AGENTS.md:** zero PII (logs, filenames, git, errors), pause_for_human awaited,
  no auto-click of submit, no CAPTCHA solving, `dynamic = 'force-dynamic'` pages.
- **FigCraft file safety:** pre-save md5 == open-time md5; `/tmp/opencode/` working copy
  and `~/Documents/` source byte-identical after every save; checkpoint-save after each
  task (`auto_save` off; session-loss incident recorded in `tasks/todo-auth-design.md`).

## Non-goals

No light mode · no marketing site/pricing/blog · no new runtime deps, external fonts,
CDNs or analytics · **no `apps/web` code changes in Gate 2** (implementation is a later,
separately-approved gate) · no 3D/WebGL/glassmorphism regardless of inspiration source.
