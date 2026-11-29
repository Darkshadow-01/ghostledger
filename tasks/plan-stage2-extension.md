# GhostLedger — Stage 2 Plan (Local-First MV3 Extension MVP, 5-Broker Assisted Slice)

Plan gate: **no extension source file is written until this document is approved.**
Stage 1 shipped and passed its gate (186 unit tests, lint/build/security exit 0, `e2e-stage1.ts`
9/9, `smoke-stage1.ts` 7/7 real-browser with zero console/CSP/unhandled errors).

---

## 0. Ground truth (verified during Stage 1, not from docs)

| Check | Result |
|---|---|
| `chrome.*` references in the tree | **zero** — the extension surface is greenfield |
| `dist/` serving | `server.ts` serves the built SPA statically in production (`express.static` + SPA fallback) — the bridge target is a normal web origin |
| Playwright | **1.65.1 installed as devDependency** this session; Chromium 159 launches from the existing `~/.cache/ms-playwright` cache (no download) |
| Evidence pipeline | `dataUrlSha256Hex` (`src/lib/account-vault.ts:832`) already hashes any PNG/JPEG/WebP data-URL; `validateConfirmationEvidence` already gates `confirmed_removed` on `after_submit` + `taken_at >= submitted_at` — **the extension must not touch either** |
| Pause flow | `PauseModal.svelte` is the single human gate for scan/opt-out; `handleCompleteScan`/`handleCompleteOptOut` accept `{fileName, mimeType, dataUrl}` evidence from it |
| Broker catalog | 38 `verified` / 62 `pending_inspection`, counts always computed at runtime — the 5-broker slice is a *subset selection*, never a fork of `BROKER_SPECS` |
| State machine | `ALLOWED_TRANSITIONS` is exhaustively pinned by `state-machine.test.ts` (28 tests) — any extension-driven state change goes through `mutateBrokerState` and inherits that gate |

### Corrections / decisions made while reading the code

1. **The bridge is `externally_connectable`, not a content script in the SPA origin.** A web page
   talks to the extension with `chrome.runtime.sendMessage(EXT_ID, msg)`; Chrome gates it with
   `externally_connectable.matches`, and the extension re-validates `sender.origin` explicitly
   (defense in depth) plus the message schema. No host permission for the SPA origin is requested.
   Inside the broker tab, the content-script ↔ in-page overlay hop uses `window.postMessage` and
   validates `event.origin` against the broker host. Both hops get hand-rolled type guards.
2. **Hand-rolled TS type guards instead of Zod.** The bridge schema is ~6 message shapes; a
   dependency is not justified for that (Stage 1 rule: no new runtime dep beyond `nodemailer`
   without written justification — this stays inside the rule by having *no* new runtime dep at
   all). Guards live in one module with table-driven tests.
3. **Playwright stays a devDependency, justified here in `tasks/`:** the eval harness must run a
   real Chromium with the MV3 extension loaded (`--load-extension` needs a persistent context);
   jsdom cannot host service workers or content scripts. It ships nothing to users, adds no
   runtime weight, and reuses the already-cached browser.
4. **No `storage` permission in the manifest.** Zero-persistence is enforced by the manifest
   itself, not by discipline: nothing in the extension may call `chrome.storage.*` (grep-enforced
   in the security scan step of the gate).

---

## 1. Safety & ethics hard rules (non-negotiable, tested)

1. **Never bypass, solve, or auto-complete CAPTCHAs / anti-bot challenges.** The flow DSL has no
   `solve` op — *by construction*, not by policy. When a broker step needs a CAPTCHA or email
   verification, the runner hits `pause_for_human`, hands control to the user in the tab, and
   resumes only on explicit confirmation.
2. **Never auto-submit a form the user has not seen.** `click` on a submit control is only ever
   reached after `pause_for_human` returned `resume` for that step (enforced by the runner's
   step-type audit test).
3. **No telemetry, no network calls other than the broker tab the user opened and the local
   GhostLedger server the SPA already talks to.**
4. **No plaintext PII in `chrome.storage` / `localStorage` / IndexedDB from extension code** —
   profile fields travel memory-only from the SPA into a single flow run and are dropped when the
   run ends (grep-enforced: zero `chrome.storage` references).
5. **Permissions最小**: `activeTab` + `scripting` + exactly 5 broker host permissions. No
   `<all_urls>`, no `tabs`, no `webRequest`, no `storage`, no content script on any host by
   default — injection happens on demand for the active tab only.

---

## 2. Manifest (MV3, the whole permission surface)

```jsonc
{
  "manifest_version": 3,
  "name": "GhostLedger Assisted Opt-Out",
  "version": "0.1.0",
  "permissions": ["activeTab", "scripting"],
  "host_permissions": [
    "https://www.peoplefinders.com/*",
    "https://www.mylife.com/*",
    "https://www.beenverified.com/*",
    "https://www.spokeo.com/*",
    "https://www.whitepages.com/*"
  ],
  "externally_connectable": {
    "matches": ["http://localhost/*", "http://127.0.0.1/*"]
  },
  "background": { "service_worker": "background.js", "type": "module" },
  "content_scripts": []   // injected on demand via chrome.scripting, never statically
}
```

- `externally_connectable.matches` is the SPA-origin pin; APP_URL in production must be added
  explicitly when the SPA leaves localhost (documented, not wildcarded).
- The extension ID is pinned in the manifest via a `key` field so the SPA can hardcode one
  `EXT_ID` constant instead of asking the user to paste an ID (open question §8.3).

---

## 3. Architecture

```
SPA (PauseModal)                         Extension (MV3)
─────────────────                        ──────────────────────────────
"Run Assisted Check in Tab"
  │ chrome.runtime.sendMessage(EXT_ID, { runFlow, brokerId, fields… })
  ▼                                       background.js (service worker)
externally_connectable +                    │ validates sender.origin + schema
sender.origin check + schema guard          ▼
                                     chrome.scripting.executeScript(activeTab)
                                            │
                                            ▼
                                    content script (broker tab)
                                      runFlow(flow, adapter)
                                        │ wait_for / fill / click /
                                        │ extract_match / capture_screenshot
                                        ▼
                                      pause_for_human ──► in-page overlay
                                        │                  (event.origin pinned)
                                        │  user solves CAPTCHA / confirms
                                        ▼
                                      result { found, profileUrl, evidence }
  ◄── sendMessage response ─────────────┘
  │  dataUrlSha256Hex → validateConfirmationEvidence (unchanged)
  ▼
mutateBrokerState(...)  (state machine gate inherited)
```

- **One direction of control, one response.** The SPA initiates; the result returns as the
  `sendMessage` promise response. The extension never pushes to the SPA and never stores
  anything.
- `background.js` re-checks `sender.origin` against an allow-list even though
  `externally_connectable` already filtered it (the guard is cheap and the test proves it fires).

---

## 4. Flow DSL (`runFlow(flow, adapter)`)

A pure function: given a declarative flow and an adapter (the DOM-touching seam), it executes
step by step. **No `solve` op exists in the type system.**

```ts
type FlowStep =
  | { op: 'wait_for'; selector: string; timeoutMs?: number }
  | { op: 'fill'; selector: string; field: ProfileField }        // value injected at run time
  | { op: 'click'; selector: string; confirm?: true }            // confirm ⇒ pause_for_human first
  | { op: 'extract_match'; selector: string; into: 'profileUrl' | 'listingId' }
  | { op: 'capture_screenshot'; label: 'before' | 'after' }
  | { op: 'pause_for_human'; reason: 'captcha' | 'email_verify' | 'review'; prompt: string };

type Flow = { brokerId: string; mode: 'scan' | 'opt_out'; steps: FlowStep[] };
```

- `runFlow` is **pure over the adapter**: `adapter` supplies `query/wait/fill/click/shot` —
  the Playwright fixture harness and the real content script are two adapters over the same
  flows. This is what makes the eval harness possible before any live-site code.
- `pause_for_human` suspends (returns a promise resolved by the overlay's "I've completed this
  step" button); the runner records `reason` in the result so the SPA can label the evidence.
- Step audit (unit test): a flow containing `click` on a submit-like selector **without** a
  preceding `pause_for_human` is rejected at validation time — the safety rule is a
  construction-time invariant, not a runtime hope.

---

## 5. The 5-broker slice (subset of `BROKER_SPECS`, ids match the catalog)

| id | flow_type | why it's in the slice | human gate |
|---|---|---|---|
| `peoplefinders` | `web_form` | simplest web-form opt-out — the happy path | review |
| `mylife` | `web_form` | second web-form variant (different field wiring) | review |
| `beenverified` | `email_verify` | email-confirmation loop back to the SPA's `awaiting_email` state | email_verify |
| `spokeo` | `email_verify` + `requires_captcha` | the combination already exercised end-to-end in `smoke-stage1.ts` step 6 | captcha |
| `whitepages` | `captcha_gate` | gate-first flow: `pause_for_human` is step 1, proving the DSL never reaches a submit behind a CAPTCHA | captcha |

- Specs (selectors, URLs, required fields) are **fixture data keyed by broker id**, loaded
  alongside the catalog — `BROKER_SPECS` itself is not forked or edited.
- Each broker gets a static-HTML fixture (saved page structure, no live scraping) under
  `tasks/fixtures/<id>/{scan,opt-out}.html`.

---

## 6. Eval harness (runs before any live-site code)

1. **Fixtures**: hand-saved/simplified HTML per broker step (form fields, CAPTCHA placeholder
   region, listing card, email-verify confirmation page). No live network in eval.
2. **Runner**: Playwright launches Chromium with the built extension loaded (persistent
   context, `--load-extension`), opens the fixture as the active tab, drives `runFlow` through
   the real content script, and asserts:
   - each flow reaches `pause_for_human` at the exact step the spec says (captcha/email),
   - `capture_screenshot` produces a decodable PNG data-URL,
   - a submit-shaped `click` before any `pause_for_human` **never happens** (the construction
     gate), and
   - the result schema matches the bridge guard.
3. **Bridge eval**: a fixture page on `http://localhost:<port>` calls `sendMessage` with valid,
   malformed, and wrong-origin messages; the eval asserts accept/reject respectively.
4. Gate: `npm run eval:extension` exits 0 with an explicit pass count (counts printed, never
   hardcoded in the assertion text).

---

## 7. SPA integration (progressive enhancement — Stage 1 behavior stays intact)

- `PauseModal` gains one optional button: **"Run Assisted Check in Tab"**. It renders only when
  `window.chrome?.runtime?.sendMessage` exists **and** the extension answers a `ping` — absent
  ⇒ the button does not render and the manual flow is 100% unchanged (this is the default state
  for every user who never installs the extension).
- On click: the SPA sends the run message with the flow's profile fields (memory-only), shows
  the existing busy state, and on response feeds the returned evidence through the **existing**
  `captureVisibleTab`-shaped payload → `dataUrlSha256Hex` → `validateConfirmationEvidence` →
  `handleCompleteScan` / `handleCompleteOptOut` — no new evidence path, no new state.
- Failure modes degrade to the manual flow with the existing banner (`activeBanner`), never to a
  stuck modal.

---

## 8. Open questions (need answers before/with approval)

1. **`git init`?** The repo is not a git repository — Stage 1 shipped without VCS. Recommend
   initializing (`git init` + initial commit of the Stage-1 state) *before* Stage 2 work so the
   extension lands as reviewable diffs. **User decision.**
2. **Zod vs hand-rolled guards** — plan recommends hand-rolled (§0.2); say so explicitly if you
   prefer Zod and I'll add it with a written justification in `tasks/`.
3. **`mylife` vs `google-results-about-you`** — MyLife keeps the slice to two plain web-form
   flows; Google's "Results about you" page is a stronger modern example but a less stable DOM.
   Plan recommends **mylife** (swap is one fixture + one table row if you disagree).
4. **Extension ID pinning** — plan uses a manifest `key` for a stable ID (SPA hardcodes it).
   Alternative: user pastes the ID once into Profile & Vault. Recommend `key` for local-first UX.

---

## 9. Waves (each gated; exact counts recorded when run)

| Wave | Deliverable | Gate |
|---|---|---|
| W0 | fixtures + eval runner + bridge guard tests exist and **fail against empty impl** (red evidence) | `npm run eval:extension` red, `npm test` includes new guard tests red |
| W1 | manifest + background + type guards + origin checks | guards green (table-driven), `grep -r "chrome.storage" extension/` empty, manifest permission set asserted by test |
| W2 | DSL runner + `pause_for_human` overlay + fixture flows for 5 brokers | `npm run eval:extension` green with printed counts; step-audit test kills a mutated flow that submits pre-pause |
| W3 | PauseModal button + SPA bridge client + evidence wiring | `npm test && npm run lint && npm run build && npm run security:scan` all exit 0 with recorded counts; manual-flow regression re-run via `smoke-stage1.ts` still 7/7 |
| W4 | docs (`tasks/` note: permissions rationale, Playwright justification, safety rules) + final counts | full gate re-run; tree free of temp files |

Definition of done for Stage 2: **all five fixture flows green in a real browser, zero new
runtime dependencies, zero `chrome.storage`/`<all_urls>`/telemetry, manual flow byte-for-byte
unchanged when the extension is absent.**
