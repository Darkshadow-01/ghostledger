# Plan: `teardown` — Competitor Crawl

Spec: `docs/SPEC-teardown.md` · Map: `docs/CAPABILITY_MAP.md`

## Approach

Sequential per-competitor loop (one focused browser, tabs visible to the user):

1. **Open site → walk all 9 surfaces** (marketing, pricing, onboarding, auth, dashboard,
   profile, settings, billing, mobile web). Screenshot each into
   `docs/teardown/screenshots/{competitor}-{surface}.png` (untracked).
2. **Sign-up attempts** per the spec policy: real attempts, ≤10 distinct approaches per site,
   hard never-list (payment / CAPTCHA / bot-wall / fake persona). Log
   `site | try# | approach | outcome` rows as they happen.
3. **Write `docs/teardown/{competitor}.md`** from the spec skeleton — matrix, flow details
   (fields, validation, password rules, recovery, SSO), profile structure, borrow/reject list.
4. **Evidence rule enforced at write time:** a cell says `analyzed` only with screenshot path
   or quoted text; otherwise `blocked (reason)` or `n/a`.

**Crawl order:** `DeleteMe → Incogni → PrivacyDuck → Kanary → Optery → Removaly`
(highest-traffic/most-protected first, so bot-wall lessons land early while tries remain cheap).

**Fallback ladder per blocked surface:** browser → `webfetch` → `websearch` (screenshots/
quoted text) → mark `blocked: <reason>`. Never upgrades past an unpassable blocker.

**Mobile web surface:** the in-app browser has no device emulation — mobile is documented
via the site's viewport meta, responsive breakpoints (`matchMedia` in `evaluate`), and any
dedicated `m.` site; marked `analyzed` only with that evidence, else `n/a (responsive-only,
documented from meta/queries)`.

**Verification checkpoints:**
- After each competitor: file exists, its 9-row matrix complete, attempt log appended.
- After all six: `README.md` with 54-cell matrix fully resolved + consolidated
  cross-competitor auth/profile patterns (the `auth-design` input), `git status` shows only
  `docs/**` (PNGs ignored), zero items on the never-list touched.

## Risks & mitigations

| Risk | Mitigation |
|---|---|
| Bot wall (Cloudflare) on a site | ≤10 varied tries, then leave + log; fallback ladder; no bypass |
| CAPTCHA appears | immediate `blocked: captcha`, leave site (spec never-list) |
| Verification email gate | ask user once to click (Review pane); else `blocked: verification` |
| Paid-only dashboard/profile | never pay; document from public demo/help-center/marketing, mark source |
| User watching gets bored / wants to take over | tabs stay visible; any tab can be taken over mid-attempt |
| Scope creep into `auth-design` | this plan covers `teardown` only; design spec written after teardown approval |

## Out of scope

Payment, CAPTCHA solving, bot-wall bypass, fake personas, anything outside `docs/`,
the `auth-design` module, any `apps/web` or `packages/*` change.

## Verification (end state)

- 6 competitor files + `README.md` in `docs/teardown/`, 54/54 cells resolved
- Attempt log ≤10 tries/site, all six sites attempted
- `git status`: only `docs/` additions; `docs/teardown/screenshots/` untracked
- Never-list clean: no payment, no CAPTCHA, no bypass, project identity only
