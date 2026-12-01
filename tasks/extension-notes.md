# GhostLedger MV3 Extension — Stage 2 Notes (counts current at v1.0.0)

Companion to `plan-stage2-extension.md` (source of truth for scope). This note records the
*why* behind the shipped surface and the one check a machine cannot perform.

## 1. Permission rationale (the entire manifest surface)

| Permission / field | Why it exists | What was deliberately NOT taken |
|---|---|---|
| `activeTab` | The only way to read/inject the broker tab the human is looking at, granted per-tab by a real gesture | `<all_urls>` — would make capture readable on every site the user visits; rejected even though it would make screenshots fully automatable |
| `scripting` | `chrome.scripting.executeScript` injects `content.js` on demand into the active broker tab | persistent content scripts on any host — none are declared; injection happens only during a run |
| `action` | Toolbar icon. **No popup** — the icon exists so a real click can grant `activeTab` for `captureVisibleTab` (Chrome grants it only from a UI gesture: action / context-menu / command / omnibox) | `tabs`, `webRequest`, `notifications` — no flow needs them |
| `host_permissions` (exactly 45) | The 37-broker slice — the original 15 (`peoplefinders`, `mylife`, `beenverified`, `spokeo`, `whitepages`, `intelius`, `peoplelooker`, `fastpeoplesearch`, `truepeoplesearch`, `ussearch`, `google-results-about-you`, `microsoft-bing`, `yahoo-search`, `facebook-off-facebook`, `instagram`) plus 22 audited catalog-verified brokers (Stage 2.8: `addresses-com`, `addresssearch-com`, `anywho-com`, `checkpeople-com`, `freepeopledirectory-com`, `gladiknow-com`, `goodsearch-com`, `familytreenow-com`, `instantcheckmate-com`, `truthfinder-com`, `callersmart-com`, `spydialer-com`, `bumper-com`, `criminalrecords-com`, `recordsfinder-com`, `recordspage-org`, `searchbug-com`, `searchpublicrecords-com`, `searchquarry-com`, `staterecords-org`, `kidslivesafe-com`, `pipl-com`) — host-matched injection/requests during a run. Multi-host brokers (`google-results-about-you`, `yahoo-search`, `facebook-off-facebook`, `addresssearch-com`, `goodsearch-com`, `spydialer-com`) carry a host per navigable origin (`search_url` + `opt_out_url`); `www.intelius.com` is shared by `intelius`, `addresses-com` and `criminalrecords-com` | any 38th broker, wildcard hosts, `<all_urls>`. The exact set is asserted in `extension/guards.test.ts` (a broadened or extra host fails the suite) |
| `externally_connectable.matches` | Origin-pins the SPA bridge to `http://localhost/*` + `http://127.0.0.1/*`; `background.js` re-checks `sender.origin` on every message | wildcard matches — when the SPA leaves localhost, its production origin must be added explicitly |
| `key` | Pins the extension ID to `cipchfieoicnnnigeibbdpppgjenlilo` so the SPA hardcodes one constant instead of asking the user to paste an ID | user-pasted IDs (worse local-first UX) |
| — | — | **`storage`**: zero-persistence is enforced by the manifest itself — nothing in `extension/` may reference `chrome.storage.*` (grep-enforced in tests/scan). Profile fields travel memory-only into a single run and die with it. |

No telemetry, no remote code, no external network calls from the extension: fixtures and the
SPA are the only things it ever talks to in dev/eval.

## 2. Safety rules (tested, not aspirational)

1. **No CAPTCHA solving, ever.** The flow DSL (`extension/flow-core.js`) has no `solve` op —
   mutation-killed by test: adding one fails the suite. Human challenges become
   `pause_for_human`; only the human's explicit Resume click continues.
2. **No auto-submit.** `validateFlow` rejects any submit-shaped `click` not preceded by a
   `pause_for_human` (construction gate, mutation-killed by test).
3. **The pause overlay is a corner panel**, never fullscreen: during a pause the human must work
   the page itself (captcha widget, email link). Nothing but Resume ends a pause — no
   auto-resume, no timeout-to-resume.
4. **Capture never widens permissions.** `captureVisibleTab` needs a per-tab `activeTab` grant
   (a real toolbar click) or `<all_urls>`. We refuse `<all_urls>`, so on a blocked capture the
   tab shows *"click the GhostLedger icon, then Resume"*; if it still fails the run returns
   `captureBlocked: true` with empty evidence and the SPA falls back to its **existing**
   Stage-1 upload gate. Evidence still flows through `dataUrlSha256Hex` →
   `validateConfirmationEvidence` unchanged. The service worker also paces capture retries
   (1.2 s, ≤3 attempts) because Chrome counts *denied* attempts against a per-second quota.

## 3. Playwright justification (dev dependency only)

- **`channel: 'chromium'` (new headless) is mandatory**: plain `headless: true` launches
  `headless_shell`, which cannot host MV3 extensions. No Xvfb needed.
- **Broker interception is DNS-level**, not `page.route`: a tab the *extension* creates starts
  its main-frame navigation before Playwright attaches its interceptor, so the request can
  escape to the live site (observed once as a real Cloudflare challenge). Evals therefore run a
  local HTTPS fixture server and pass
  `--host-resolver-rules=MAP <broker> 127.0.0.1:<port>` + `--ignore-certificate-errors` —
  genuinely offline, and the production 45-host manifest is what gets exercised.
- Playwright stays a **devDependency**; zero new runtime dependencies were added (plan rule).

## 4. The one manual check (cannot be automated)

Chrome grants `activeTab` only from a real human gesture — verified dead ends: CDP keypresses
don't fire action accelerators, programmatic `chrome.action.openPopup()` never grants,
Playwright `grantPermissions` rejects `activeTab` as unknown. So **one manual run** verifies the
capture grant path end-to-end:

1. `npm run build`, then load `extension/` unpacked (`chrome://extensions` → Developer mode →
   Load unpacked) — the pinned ID must show `cipchfieoicnnnigeibbdpppgjenlilo`.
2. Start the app (`npm run dev` or the built server), open any broker's PauseModal — the
   **"Run Assisted Check in Tab"** button appears only while the extension answers `ping`.
3. Run an assisted check; when the tab shows *"click the GhostLedger icon, then Resume"*, click
   the **GhostLedger toolbar icon**, then Resume.
4. Expected: the run returns real screenshot evidence (the modal shows *Assisted run complete*)
   instead of the *"attach proof below"* upload fallback. Both outcomes are valid; only the
   first proves the grant path.

Everything else in that flow is machine-verified: `npm run eval:extension` (79 checks, 74 flows,
real extension, offline fixtures) and `npx tsx tasks/e2e-stage2-extension.ts` (SPA + extension +
fixtures + state transition + hash-chained ledger, 7 steps).

## 5. Running the gates (recorded counts, v1.0.0)

```bash
npm test                 # 314 tests / 79 suites (extension guards included)
npm run lint             # svelte-check + tsc --noEmit: 0 errors, 0 warnings
npm run build            # vite build (serves dist/ in production)
npm run security:scan    # zero exposed files / secret leaks / unsafe DOM sinks
npm run eval:extension   # MV3 browser eval — 79 checks, 74 flows, offline
npx tsx tasks/e2e-stage1.ts                # Stage 1 regression (9 steps)
npx tsx tasks/e2e-stage2-extension.ts      # Stage 2 mocked-offline MV3 E2E (7 steps)
npx tsx tasks/smoke-stage1.ts              # manual-flow smoke (7 steps) — must stay green:
                                           # the assisted button is invisible without the extension
npx tsx tasks/e2e-stage2-6-custom.ts       # custom-broker lifecycle E2E (8 steps)
npx tsx tasks/e2e-stage2-7-restore.ts      # ZIP export/restore browser E2E (11 steps)
```

All temp DBs/certs/profiles live under `/tmp/opencode` and are removed in `finally`;
`.data/ghostledger.db` is never touched by any of these (they all set `DB_PATH` to a temp dir).
