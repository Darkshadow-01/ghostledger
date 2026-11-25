# Spec: Competitor Teardown (module: `teardown`)

## Objective

Study all six competitors — **DeleteMe, Incogni, PrivacyDuck, Kanary, Optery, Removaly** — across every
surface they expose without and *with* an account, and produce a written teardown that a designer can
build GhostLedger's Sign Up / Sign In / User Profile screens from.

- **User:** the design phase (`auth-design`) and, through it, GhostLedger users.
- **Why:** these six train the UX expectations of anyone shopping for data-removal services; their
  auth and profile patterns are the bar GhostLedger's account layer will be judged against.
- **Success:** every cell of the coverage matrix is `analyzed`, `blocked (reason)`, or `n/a` — no
  silent gaps — and the teardown ends with an explicit "patterns to borrow / patterns to reject"
  section per competitor.

## Sign-up attempt policy (user-mandated)

- **Attempt real sign-up on all six sites, as hard as possible.**
- **≤ 10 tries per site.** A "try" = one distinct approach (pricing CTA, direct `/signup`,
  app subdomain, login-page "create account", locale/UA variant, etc.). Repeating a failed
  approach verbatim does not count as a new try — vary it.
- After 10 failed tries (or an unpassable blocker), **leave that site**, log it as
  `left after N tries — <reason>`, and move on. No bypassing.
- **Hard limits (never, regardless of try count):**
  - Never enter payment details or start a paid trial.
  - Never solve or bypass a CAPTCHA → log `blocked: captcha` and leave the site.
  - Never bypass bot walls (Cloudflare etc.) → log and leave.
  - Never fabricate personas; only the project identity below.
- **Identity used in forms:** `Darkshadow-01 <ashutosh.bhandari912@gmail.com>` — no phone number,
  no home address, no other real personal data in any competitor form.
- **Email verification:** I cannot read the inbox. If a site gates behind a verification email,
  ask the user once (browser is visible in the Review pane) to click the link; if unavailable,
  log `blocked: verification` and continue.
- Every attempt is logged: `site | try# | approach | outcome`.

## Tech Stack

- **Browser:** OpenCode in-app browser (`tools.browser.*`) — tabs visible to the user in the
  Review pane; they can take over any stuck tab.
- **Fallback:** `webfetch`, `websearch` when the browser is blocked — record as `blocked`,
  never as `analyzed` without evidence.
- **Docs:** Markdown only. No new dependencies. No code.

## Commands

No build/test commands — this module writes documentation.

- Verify: coverage matrix check (Testing Strategy below)
- Preview: `tools.browser.preview({ path })` for screenshots shown to the user

## Project Structure

```
docs/teardown/
  README.md                    → coverage matrix, attempt log, cross-competitor pattern summary
  deleteme.md incogni.md privacyduck.md kanary.md optery.md removaly.md
  .gitignore                   → contains "screenshots/" (evidence never committed)
  screenshots/{competitor}-{surface}.png   (untracked, local only)
```

## Code Style

One real skeleton beats prose — every per-competitor file follows this:

```markdown
# <Competitor>

## Surfaces
| Surface | Status | Evidence |
|---|---|---|
| marketing | analyzed | screenshots/deleteme-marketing.png |
| pricing | analyzed | ... |
| auth | analyzed (account created, try 3) | ... |
| ... | blocked: captcha | attempt log row 7 |

## Sign-up flow
Fields, validation, password rules, recovery, SSO present? — exact copy where it matters.

## Sign-in flow
...

## Profile / account settings
Sections, order, masking, destructive actions.

## Patterns to borrow / reject
- borrow: <pattern> — why it fits a zero-egress local vault
- reject: <pattern> — why it conflicts
```

## Testing Strategy

This is research, not code — the "tests" are completeness and honesty checks:

- **Coverage matrix:** 6 competitors × 9 surfaces (marketing, pricing, onboarding, auth,
  dashboard, profile, settings, billing, mobile web) = 54 cells; each cell is
  `analyzed` / `blocked (reason)` / `n/a`. Written in `docs/teardown/README.md`.
- **Attempt log:** every sign-up try logged with approach + outcome; ≤10 per site.
- **Evidence rule:** a cell may only say `analyzed` with a screenshot or quoted page text.
- **Design handoff:** each competitor file ends with borrow/reject patterns; `README.md`
  ends with a consolidated cross-competitor section the `auth-design` spec consumes.
- **No-repo-code rule:** only `docs/**` files added; `git status` shows nothing else.

## Boundaries

- **Always:** log every attempt; mark gaps honestly; use only the project identity;
  keep evidence for every `analyzed` cell.
- **Ask first:** committing screenshots to git; anything with real-world effect beyond
  account creation (sending messages, contacting support).
- **Never:** payment details / paid trials; CAPTCHA solving or bypass; bot-wall bypass;
  fabricating identities; modifying anything outside `docs/`; analytics/telemetry of any kind.

## Success Criteria

- [ ] All 6 competitor files exist, each with the full 9-surface matrix + borrow/reject section
- [ ] `README.md` coverage matrix: all 54 cells resolved, zero silent gaps
- [ ] Sign-up attempted on all 6; attempt log shows ≤10 tries per site with outcomes
- [ ] Zero payment details entered; zero CAPTCHAs solved; zero bot walls bypassed
- [ ] Consolidated cross-competitor auth/profile pattern summary present (input to `auth-design`)
- [ ] `git status` shows only `docs/teardown/**` (plus this spec + map)

## Open Questions

Resolved 2026-11-21:
1. **10 tries per site** (confirmed).
2. **Screenshots kept out of git** (confirmed) — stored in `docs/teardown/screenshots/`,
   ignored via `docs/teardown/.gitignore`; referenced by path in the docs, never committed.
