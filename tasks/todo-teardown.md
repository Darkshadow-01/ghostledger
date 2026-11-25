# Tasks: `teardown`

Spec: `docs/SPEC-teardown.md` · Plan: `tasks/plan.md` · Ordered by dependency.

- [x] Task 1: Scaffold `docs/teardown/`
  - Acceptance: `README.md` with empty 54-cell coverage matrix + attempt-log table; `.gitignore` containing `screenshots/`; `screenshots/` dir exists
  - Verify: `git status` shows `docs/teardown/` tracked files but no PNG can appear untracked
  - Files: `docs/teardown/README.md`, `docs/teardown/.gitignore`

- [x] Task 2: Crawl **DeleteMe**
  - Acceptance: `docs/teardown/deleteme.md` — 9-surface matrix resolved (evidence per `analyzed` cell), sign-up attempted (≤10 varied tries, logged), borrow/reject section present
  - Verify: evidence rule (screenshot path or quote per cell); attempt log rows appended to `README.md`
  - Files: `docs/teardown/deleteme.md`, `docs/teardown/screenshots/deleteme-*.png` (untracked), `docs/teardown/README.md`

- [x] Task 3: Crawl **Incogni** — same acceptance/verify as Task 2 (`incogni.md`, `incogni-*.png`)
  - Files: `docs/teardown/incogni.md`, `docs/teardown/screenshots/incogni-*.png`, `docs/teardown/README.md`

- [x] Task 4: Crawl **PrivacyDuck** — same (`privacyduck.md`)
  - Files: `docs/teardown/privacyduck.md`, `docs/teardown/screenshots/privacyduck-*.png`, `docs/teardown/README.md`

- [x] Task 5: Crawl **Kanary** — same (`kanary.md`)
  - Files: `docs/teardown/kanary.md`, `docs/teardown/screenshots/kanary-*.png`, `docs/teardown/README.md`

- [x] Task 6: Crawl **Optery** — same (`optery.md`)
  - Files: `docs/teardown/optery.md`, `docs/teardown/screenshots/optery-*.png`, `docs/teardown/README.md`

- [x] Task 7: Crawl **Removaly** — same (`removaly.md`)
  - Files: `docs/teardown/removaly.md`, `docs/teardown/screenshots/removaly-*.png`, `docs/teardown/README.md`

- [x] Task 8: Consolidate `README.md` + final verification
  - Acceptance: all 54 cells resolved (`analyzed`/`blocked (reason)`/`n/a`), attempt log complete (≤10/site, all six attempted), consolidated cross-competitor auth/profile patterns section (the `auth-design` input) written
  - Verify: never-list audit (no payment, no CAPTCHA, no bypass, identity-only forms); `git status` = only `docs/**` + `tasks/**` + spec/map; zero files outside `docs/`/`tasks/`
  - Files: `docs/teardown/README.md`
