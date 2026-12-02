# Phase 5 verification report

**Date:** 2026-12-02
**Baseline:** `448e0ac` (Phase 3) + this quality pass
**Verdict:** live automation is **NO-GO** (see `docs/PIVOT-MEMO.md`); the core product
quality pass is **GO**.

## Gate results

| Check | Command | Result |
|---|---|---|
| Unit + integration | `npm test` | **417/417**, 104 suites, 0 fail |
| Types + a11y | `npm run lint` | 0 errors, 0 warnings |
| Production build | `npm run build` | ok (3786 modules) |
| Security scan | `npm run security:scan` | passed — 0 exposed files, 0 secret leaks, 0 unsafe DOM sinks |
| Extension eval | `npm run eval:extension` | **80 checks / 74 flows** |
| End-to-end | `tasks/e2e-stage2-extension.ts` | **7 steps**, 0 console / CSP / unhandled |
| Fresh DB schema | `createDatabase()` on a temp path | `user_version=5`, **0 PII columns** |
| Legacy DB untouched | `.data/ghostledger.db` | sha256 `2914a556…d985a4`, 126,976 B, mtime unchanged |

## What changed in this pass

### Live spike result (the reason for the pivot)

`tasks/live-spike-results.json`: **0/5** brokers reached even the first gate, **0** forms
filled. Four sites lost the flow to a tab-close race (`tab_closed_before_gate`); the one
site that reported an explicit error waited on `#optout-form`, a fixture-only selector.
Root cause: Phase 3 delivered framework-safe *fill*, not live *connectors*. No connector
work was added after the verdict.

### Form audit

Every form was traced for validation → disabled/loading state → error exit → success exit:

- Auth: sign-up, sign-in, MFA challenge, offline recovery, reset request, reset confirm —
  already guarded; unchanged.
- Profile: save, password change, recovery-key rotation, MFA enable, MFA disable — buttons
  were disabled but the handlers had no re-entry guard. Added `if (busy) return`.
- Onboarding, delete-account: already guarded; unchanged.
- Custom broker (add + edit), breach check, HIBP paste — added `if (busy) return`.
- No dead ends found: every async path has a `catch` with a user-visible message and a
  `finally` that clears the busy flag.

### Async resilience

`src/lib/api-client.ts`: every request now carries a 15 s `AbortSignal.timeout`. Timeout
and abort map to *"The request timed out. Check your connection and try again."*; a
malformed JSON body maps to *"The server returned an invalid response."*. The bootstrap
promise already cleared itself in `finally`, so a failed bootstrap is retryable.
Pinned by `src/lib/api-resilience.test.ts` (4 tests).

### UX debt

| Item | Implementation | Test |
|---|---|---|
| Local TOTP QR | `src/lib/qr.ts` byte-mode encoder → `qrPathData`, rendered as `<rect>` + `<path>` in `ProfileView.svelte`; no network, no `{@html}` | `src/lib/qr.test.ts` — matrices pinned to Nayuki `qrcodegen`, optimal mask check |
| Sign-up recovery back-check | `src/lib/recovery-check.ts`; one random non-`GL` segment must be retyped before the vault opens | `src/lib/recovery-check.test.ts` (6) |
| Modal focus trap | `src/lib/focus-trap.ts` applied to Pause, Delete, Legal, Command Launcher and the evidence lightbox | `src/lib/focus-trap.test.ts` (4) |
| Debug button guard | "Mark recheck overdue" only renders with `?debug=1` | lint/build |
| Evidence lightbox | Click-to-inspect overlay in `BrokerDetailView.svelte` | e2e |
| Honest dashboard split | `familyOf()` in `src/lib/brokers.ts`; dashboard shows *data brokers* vs *search & social guides* separately | `src/lib/brokers.test.ts` (3 new) |

## Honest limits

- The QR encoder is deliberately narrow: byte mode, ECC M, versions 1–10. That covers an
  `otpauth://` URI; anything larger throws instead of producing a wrong code.
- The live spike still cannot be reproduced from this machine; the NO-GO rests on the
  recorded run.
- The offline extension eval runs against static fixtures, so it proves the connector code
  executes, not that a live React form keeps the value. That remains the main fidelity risk
  and is why no automation claim is made.
- `.data/ghostledger.db` is a legacy v1 database with plaintext columns; it is intentionally
  untouched and never read by the app after migration.
