# Option B — Prefilled Search + Human-Gated Match Confirmation

**Status:** approved 2026-12-03. Phase 1 implements the gate below.
**Gate reading:** 9/10 human-gated. `MyLife` is excluded from prefill templates
because no working search URL could be confirmed (home-page GET params are ignored
server-side; `/search` 404s; `/people-search` is challenge-walled).

## What this is, and what it is not

GhostLedger builds a broker search URL **locally from the unlocked vault**, opens
one broker tab at a time, and asks the human to clear the challenge and confirm
the listing. It never scrapes in the background, never bypasses a CAPTCHA, never
submits a form, and never sends search terms to GhostLedger's server.

UI copy is pinned to **"Assisted Search (Extension)"** and **"Open live search"**.
No screen may claim automated scanning or automated removal.

## Why Option B cleared the phase gate

| Broker | GET URL shape | Evidence |
|---|---|---|
| Spokeo | `/search?q={name}+{city}+{state}` | 200, canonical redirect, results render |
| Intelius | `/people-search/{First-Last}/{ST}` | 200, results render (state-level proven) |
| USSearch | `/search?firstName=&lastName=&city=&state=` | 200 with name+state |
| BeenVerified | `/rf/search/person?fname=&ln=&city=&state=` | 200 SPA shell, query preserved |
| PeopleLooker | `/people-search/{First-Last}/{ST}` | URL preserved; challenge clears in a browser |
| Whitepages | `/name/{First-Last}/{City-ST}` | URL preserved; Cloudflare |
| PeopleFinders | `/search/people?firstName=&lastName=&city=&state=` | URL preserved; challenge |
| FastPeopleSearch | `/name/{first-last}_{city-st}` | URL preserved; Cloudflare |
| TruePeopleSearch | `/results?name=&citystatezip=` | URL preserved; Cloudflare |
| MyLife | — | excluded: no working prefill |

The 6 challenge-walled brokers are usable **because the flow pauses before it
extracts**: the human clears the wall in the tab, then the run continues. Without
that pause the screenshot would capture the interstitial.

## Phase 1 change set

### Shared URL builder (one source of truth)

- `extension/search-url.js` — plain JS, no dependencies.
  - `SEARCH_TEMPLATES`: 9 brokers, `{ template, required }`.
  - `buildSearchUrl(brokerId, fields)`: required-field check, `encodeURIComponent`,
    optional city/state cleanup, HTTPS-only, explicit host allowlist, unknown
    broker or missing required field → `null`.
  - Templates may only reference `first_name`, `last_name`, `city`, `state`.
    No email, phone, street address, or ZIP.
- Consumed by:
  - `extension/background.js` — assisted scan opens the prefilled URL.
  - `src/components/PauseModal.svelte` — manual **"Open live search"** link.

### Challenge gate

- `extension/specs.js` — `challenge: true` on BeenVerified, PeopleLooker,
  Whitepages, PeopleFinders, FastPeopleSearch, TruePeopleSearch.
  Their scan flow is `pause_for_human("Clear the security check in the page,
  then click Resume.")` → settle → extract → capture.

### Human confirmation

- `src/components/PauseModal.svelte`:
  - Remove `resolveMatchAction(...) === 'select'` auto-selection.
  - Render each captured card with its matcher verdict and explicit
    **Confirm Match** / **Not Me** buttons.
  - Nothing is `found` until a card is confirmed, or the human uses the manual
    radio/URL fallback (0-card pages keep that path).
  - Confirming sets the listing URL and `found`; rejecting clears it. All cards
    rejected → `not_found`.
- `src/lib/extension.ts` — for scan runs, send the four search fields
  (`first_name`, `last_name`, `city`, `state`) in addition to the broker's
  opt-out `required_fields`; opt-out payloads stay minimized.

### Bridge default

- `src/lib/extension.ts` — extension bridge enabled unless explicitly disabled
  (`VITE_EXPERIMENTAL_EXTENSION !== '0'`). It still renders only when the
  extension answers `ping`; absence degrades to the manual prefilled link.
- Comments and `docs/PIVOT-MEMO.md` updated so the "off by default" claim is not
  left stale.

## Red tests (written first)

- `extension/search-url.test.ts`
  - exact URL per broker, name/state fallbacks, unknown → `null`,
    missing required → `null`, HTTPS + allowlisted host, field minimization.
- `tasks/e2e-stage2-extension.ts`
  - two-card scan: **Not Me** on the namesake, **Confirm Match** on the real
    listing; the next modal proves the confirmed URL was stored.
  - challenge pause is part of the peoplefinders scan flow.

## Gates

`npm test`, `npm run lint`, `npm run build` (SRI), `npm run security:scan`,
`npm run eval:extension`, `e2e-stage1`, `e2e-stage2-extension`,
`e2e-stage2-6-custom`, `e2e-stage2-7-restore`, `smoke-phase2`, `smoke-stage1`,
`import-graph.test.ts`, DB mtime/size unchanged, clean tree, commit on `main`.

## Out of scope

- MyLife prefill (no confirmed URL).
- Live DOM selectors beyond the existing generic card capture.
- Server changes, new extension permissions, `<all_urls>`, disk storage.
