# Pivot memo — live spike NO-GO

**Date:** 2026-12-02
**Trigger:** `tasks/live-spike.ts --live` against the five Phase 3 brokers
**Decision:** **NO-GO** on live assisted opt-out automation.

## What the live spike actually measured

The harness drove the real MV3 extension through the same bridge the SPA uses, stopped at
the first human gate, and never clicked Resume. Raw output:
`tasks/live-spike-results.json`.

| Broker | Status | First gate | Fill | Failure mode |
|---|---|---|---|---|
| Whitepages | error | — | — | tab closed before gate (flow errored) |
| Spokeo | error | — | — | tab closed before gate (flow errored) |
| FastPeopleSearch | no_gate | — | — | `step_0_wait_for: timeout:#optout-form` |
| TruePeopleSearch | error | — | — | tab closed before gate (flow errored) |
| Intelius | error | — | — | tab closed before gate (flow errored) |

- **0/5 reached even the first human gate** (0%, below the 40% NO-GO floor).
- **0/5 filled a form**; no React/SPA fill could be verified.
- No anti-bot challenge was recorded as the blocker on this run — the flow died before it
  could observe one.

The one explicit error is the tell: the flow waited for `#optout-form`, a selector that
exists only in the offline fixtures. The other four failed the same way; the harness lost
their exact error to a tab-close race (`tab_closed_before_gate`), not to a different cause.

## Root cause

Phase 3 built **framework-safe fill**, not **live connectors**. The per-host files made
React-controlled inputs accept a value, but the flows still target fixture-shaped
selectors (`#optout-form`, `#of-first`, `#captcha-widget`). Live broker pages do not use
those selectors. The offline eval stayed green because it serves the fixtures; that is
exactly the blind spot the live spike was meant to expose.

This is a product finding, not a harness bug: there is no live automation to salvage.

## What we stop claiming

- We do **not** claim automated or reliable live broker opt-out.
- We do **not** claim the extension can complete a live removal without a human.
- We do **not** present the offline eval as evidence of live coverage.

The extension remains a **human-gated form assistant**: it can prefill a form it
recognises, pause for every CAPTCHA and email step, and capture evidence. It is proven
against fixtures and against the SPA end-to-end; it is not proven against live broker DOM.

## Update 2026-12-03 — Option B prefilled search

The bridge is now on by default (still `ping`-gated) and is labelled **"Assisted
Search (Extension)"** in the UI. It builds a broker search URL locally from the
unlocked vault, opens one tab, pauses before extraction on challenge-walled
brokers, and renders captured cards for an explicit **Confirm Match / Not Me**
decision. It still does not scrape in the background, solve a CAPTCHA, submit a
form, or send search terms to GhostLedger's server. It is also still not proven
against live broker DOM; absence of the extension degrades to the manual
**"Open live search"** link.

## What is proven and worth building on

1. **Zero-knowledge vault.** AES-256-GCM envelope, client-side KDF, zero PII server-side.
   The server stores opaque ciphertext, opaque broker ids and a yes/no recheck flag.
2. **Evidence integrity.** Content-addressed encrypted blobs, SHA-256 per file, a
   hash-chained audit ledger that re-verifies end to end, and a ZIP archive that is
   re-verified before restore.
3. **Evidence-gated dossier engine.** A record can only advance to `confirmed_removed`
   with valid confirmation evidence; the state machine refuses unsupported claims.
4. **Statutory escalation scaffolding.** Jurisdiction, deadlines, recheck scheduling and
   demand-letter/dossier export already exist; they do not depend on broker automation.

## Repositioned product

**GhostLedger — a local-first compliance vault for personal-data removal.**

- **Zero-Knowledge Compliance Vault:** encrypted profile, broker state, evidence and audit
  history; the server cannot read any of it.
- **Evidence-Gated Dossier Engine:** every removal claim is backed by captured proof and a
  verifiable ledger; unsupported claims are structurally blocked.
- **Statutory Escalation:** when a broker does not comply, generate a dated, evidence-backed
  demand package (jurisdiction-aware) and track the response deadline.
- **Human-gated assisted flow (optional):** a form assistant that prefills recognised
  pages and pauses for every human step — explicitly not an automation guarantee.

## What Phase 4 does

Phase 4 is a **quality pass on the proven core**, not more connectors:

1. Form audit: every form has validation, a disabled/loading state, an error exit and a
   success exit; no dead ends.
2. Async resilience: bounded timeouts, abort handling, user-visible errors; no infinite
   spinners.
3. High-ROI UX debt: local TOTP QR, sign-up recovery back-check, modal focus trap, debug
   button guard, evidence lightbox, honest dashboard split.
4. Cleanup and the final verification report.

## Success criteria for the repositioned product

- A user can record a broker, attach evidence, advance state only with proof, export a
  dossier, and track a statutory deadline — entirely from the encrypted vault.
- Every claim in the UI maps to a stored, hashed artefact.
- No screen implies automated removal that the system cannot deliver.
