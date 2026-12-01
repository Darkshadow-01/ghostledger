# Stage 2.8 (Option B) — Scale MV3 Extension from 15 → 37 Verified Brokers

Status: **APPROVED** (Plan Gate passed in-session; execution authorized).
Base: `3949f0d` on `main` (Stage 2.7). All 9 gates green (314/314 unit).

## Objective

Grow the assisted extension slice from 15 → **37** verified brokers (≥35) by
adding **22 catalog-verified brokers**, keeping the permission surface strictly
exact-match (`["activeTab", "scripting"]` only, no `<all_urls>` / `storage` /
`tabs` / `webRequest`), with eval-first red→green proof.

## Selection (22 new — all `spec_status: 'verified'`)

Hygiene: excludes every `retired` row and the 3 Wayback-only bot-walled
entries (`usphonebook-com`, `freepeoplesearch-io`, `idcrawl-com`); `quora`
stays outside as the E2E negative control.

| Category | ids | flow_type |
|---|---|---|
| People Search (10) | `addresses-com`, `addresssearch-com`, `anywho-com`, `checkpeople-com`, `freepeopledirectory-com`, `gladiknow-com`, `goodsearch-com`, `familytreenow-com`, `instantcheckmate-com`, `truthfinder-com` | 7 web_form, 2 email_verify, 1 captcha_gate (`familytreenow-com`) |
| Reverse Phone (2) | `callersmart-com`, `spydialer-com` | 1 email_verify, 1 captcha_gate (`spydialer-com`) |
| Public Records (8) | `bumper-com`, `criminalrecords-com`, `recordsfinder-com`, `recordspage-org`, `searchbug-com`, `searchpublicrecords-com`, `searchquarry-com`, `staterecords-org` | 5 web_form, 3 email_verify |
| Identity (2) | `kidslivesafe-com`, `pipl-com` | 1 web_form, 1 email_verify |

All 22 carry `requires_captcha: true` + `requires_email_verification: true`
(every opt-out flow pauses for both) and category-default `required_fields`
(5 fields; `first_name+last_name+email` for the two reverse-phone rows).

Flow shapes: `standardOptOut({fields, captcha: true, email: true})` for all
except `familytreenow-com` and `spydialer-com` (captcha_gate) →
`gateFirstOptOut({fields, email: true})` (new optional `email` flag).

## Permission surface

- `permissions` unchanged: `["activeTab", "scripting"]`.
- **+27 exact hosts → 45 total** (18 existing + 27 new; `www.intelius.com`
  reused by `addresses-com` and `criminalrecords-com`):
  `addresses.com`, `addresssearch.com`, `www.addresssearch.com`, `anywho.com`,
  `checkpeople.com`, `freepeopledirectory.com`, `gladiknow.com`, `goodsearch.com`,
  `www.goodsearch.com`, `familytreenow.com`, `instantcheckmate.com`,
  `truthfinder.com`, `callersmart.com`, `spydialer.com`, `www.spydialer.com`,
  `bumper.com`, `criminalrecords.com`, `recordsfinder.com`, `recordspage.org`,
  `searchbug.com`, `www.searchbug.com`, `searchpublicrecords.com`,
  `searchquarry.com`, `www.searchquarry.com`, `staterecords.org`,
  `kidslivesafe.com`, `pipl.com`.
- Bare + `www` pairs exist because the catalog's `search_url` (bare) and
  `opt_out_url` (www) genuinely straddle for 5 brokers.
- Negative control: **`quora`** (verified, out-of-slice) →
  `tasks/e2e-stage2-extension.ts` needs no logic change.

## Drift-parser decision (approved): Option (A)

`extension/guards.test.ts` replaces the raw-text `catalogSpec()` helper
(`indexOf("id: '<id>'")` + 900-char window — cannot resolve factory ids,
whose id is computed from `domain:`) with
`BROKER_SPECS.find((s) => s.id === id)`. The four drift assertions keep their
semantics; the window-contamination hack and duplicated default-field logic
disappear.

## Minor design points (approved)

- `gateFirstOptOut` gains an optional `email` flag (for the 2 captcha_gate +
  email rows), mirroring `standardOptOut`.
- `anywho-com` keeps its catalog redirect target (spokeo already permitted).
- Eval/E2E/SPA all derive hosts, SAN, resolver rules and counts from
  `HOST_TO_BROKER`/`SPECS` — no hardcoded lists to update there.

## Eval-first sequence (red → green)

1. **RED** `extension/guards.test.ts` — slice `=== 37` + exact sorted id
   list; manifest hosts `=== 45` + exact sorted list (both assertion sites);
   Option (A) drift helper. Confirm `npm test` red.
2. `extension/specs.js` (+22 specs, `gateFirstOptOut` email flag) +
   `extension/evals/fixtures.ts` (+27 `HOST_TO_BROKER` entries).
3. **RED** `npm run eval:extension` — `content_unreachable` on the new hosts
   before manifest grants them.
4. `extension/manifest.json` (+27 hosts) → **GREEN** eval
   (**74 flows**, ~79 checks) + **GREEN** `npm test`.
5. Docs: `tasks/extension-notes.md` counts/rows, stale `15-broker` comment in
   `tasks/e2e-stage2-extension.ts`, header comments in the three extension
   files. Historical plans untouched.

## Gates (9, unchanged) + hygiene

`npm test` (314, updated expectations) · `npm run lint` · `npm run build` ·
`npm run security:scan` · `npm run eval:extension` (74 flows) ·
`e2e-stage1` (9/9) · `e2e-stage2-extension` (7/7) · `smoke-stage1` (7/7) ·
`e2e-stage2-6-custom` (8/8) — plus `.data/ghostledger.db` untouched, zero temp
files, single clean commit on `main`, zero new runtime deps.

## Risks

- The 22 flows are offline-fixture-shaped (selectors are sanitized stand-ins);
  live-site selector drift remains out of scope (stated since Stage 2.5).
- 45 exact hosts is a larger surface than 18 — mitigated by the exact-set
  assertion (any wildcard/extra host fails the suite) and no new permissions.
