# GhostLedger — Product Requirements Document

> **Status:** Approved · Phase C Complete  
> **Last updated:** 2026-11-19

---

## 1. Problem

Every time you search your name on people-search sites (Spokeo, Whitepages, BeenVerified, Intelius, etc.), your home address, phone number, relatives, employment history, and estimated income are sold openly. Data brokers charge $5–$30/month to "hide" data they never should have collected. Worse, every existing removal service:

| Service | Trust problem |
|---|---|
| **Incogni / Kanary** | Sends your PII to a third-party server to orchestrate removals |
| **Optery** | Cloud-stored profile; screenshots are on their server, not yours |
| **EasyOptOuts** | Runs remotely; you have no visibility into what was actually submitted |
| **DDG Personal Information Removal** | Local-first philosophy but US-only beta, closed source, closed state |

**Root cause:** None of these are open, local-first, and auditable. Users must trust a company with the most sensitive data imaginable.

---

## 2. Target User

- **Primary:** Privacy-conscious individuals in the US who want to remove their information from data broker sites without handing that information to yet another company.
- **Secondary:** Journalists, activists, domestic-abuse survivors, and anyone with elevated personal risk who cannot trust cloud services.
- **Technical bar:** Comfortable installing Node.js and running `npx`. Not required to write code.

---

## 3. Competitive Positioning

| Dimension | GhostLedger | DDG PIR | Optery | EasyOptOuts |
|---|---|---|---|---|
| PII leaves device | ❌ Never | ❌ Never | ✅ Cloud | ✅ Cloud |
| Removal evidence | ✅ Local screenshots | ❌ None | ✅ Cloud screenshots | ❌ None |
| Open source | ✅ Full | ❌ Closed | ❌ Closed | ❌ Closed |
| Offline capable | ✅ Eval suite | ❌ Unknown | ❌ No | ❌ No |
| CAPTCHA honesty | ✅ Pauses for human | Unknown | Unknown | Unknown |
| State machine honesty | ✅ 5-state tracking | Unknown | Partial | Unknown |
| Cost | Free (self-hosted) | Free (waitlist) | $3–$17/mo | $20/yr |

**Positioning statement:** GhostLedger is the only removal tool where your data never leaves your machine, evidence lives in your filesystem, and the state machine never lies.

---

## 4. Core User Flows

### 4.1 First-Run Setup
1. User runs `npx ghostledger` → opens `localhost:3000`.
2. User fills a **local profile form** (name, DOB, known addresses, phone, email). Data encrypted to `~/.ghostledger/vault.db`.
3. User sets a vault passphrase (derived key via Argon2id; never stored in plaintext).

### 4.2 Scan
1. User clicks **Scan Now**.
2. Runner opens Playwright browser sessions (locally, headed), visits each broker's search page, and takes a **before screenshot**.
3. Each broker result is classified: `not_found` | `found`.
4. Dashboard shows a table of brokers with status, last-scanned timestamp, and before-screenshot thumbnail.

### 4.3 Assisted Opt-Out
1. User clicks **Remove** on a `found` broker.
2. Runner navigates to the opt-out page. At every CAPTCHA, identity-verification gate, or final submit button → **pauses and surfaces a `pause_for_human` dialog** in the UI.
3. User completes the gated step in the browser window (visible, headed).
4. User clicks **Continue** in the dashboard.
5. State transitions: `found` → `submitted` → `awaiting_email` (if email confirmation required) → `confirmed_removed`.
6. **Confirmation-evidence gate:** `confirmed_removed` is only reachable with on-disk proof — the vault re-hashes the after-submit screenshot and requires it to be untampered and taken at/after submission. Without proof the state does not advance and the user sees why.

### 4.4 Verification
1. User re-runs **Scan** on any broker at any time (each spec's `recheck_days` records the recommended interval).
2. A recheck never silently overwrites history: a clean recheck of a removed/in-flight record leaves the state **unchanged** and attaches `recheck` evidence plus an audit note.
3. If a previously removed record reappears → state = `reappeared`, user alerted; they can re-run opt-out from the evidence viewer with before/after screenshots side by side.

### 4.5 Evidence Export & Wipe
1. **Export:** one click (`Export My Data`) downloads a ZIP of `manifest.json`, `ledger.json`, `profile.json`, and every evidence screenshot (no PII in filenames). The ZIP is **unencrypted** — the dashboard says so next to the button — and the response is served with `Cache-Control: no-store`.
2. **Wipe:** single button deletes vault + screenshots, confirmed with the passphrase. A wrong passphrase deletes **nothing** and surfaces an authentication error.

### 4.6 Accountability (ledger, notice, dossier)
1. **Audit ledger:** every state change, evidence attach, and recheck note lands in a hash-chained `audit_log`. The dashboard badge shows the entry count; `GET /api/ledger` serves the chain as verifiable JSON (`no-store`, `423` locked) with a `firstBrokenId` when tampering is detected.
2. **Statutory notice:** each broker page shows the applicable right-to-delete cite for the record's jurisdiction (CCPA § 1798.105, GDPR Art. 17, PDPA ss. 21/25) with submission and recheck dates — visible whenever a recheck deadline is overdue.
3. **PDF dossier:** one click downloads `{uuid}-dossier.pdf` — the evidence bundle rendered offline via Playwright (`application/pdf`, `no-store`).

### 4.7 Due-for-Recheck queue & Drift Radar
1. **Due queue:** every scan commit persists a `recheck_due` deadline (spec's `recheck_days`). A "Due for Recheck only" filter narrows the table to overdue records, each flagged with a badge; zero-transition rechecks reset the clock without touching state.
2. **Drift Radar (`pnpm drift`):** an opt-in, rate-limited, zero-PII live canary probes each broker's search + opt-out page for selector presence and classifies `unreachable > challenge_gated > selector_drifted > healthy` into `drift-report.json` (gitignored). It is never a CI gate.

---

## 5. Explicit Non-Goals

- ❌ No cloud sync, no account creation, no telemetry.
- ❌ No automatic CAPTCHA solving (never, not even heuristic).
- ❌ No "submit on behalf of user" without explicit human confirmation step.
- ❌ No support for non-US brokers in MVP.
- ❌ No browser extension (Phase 1 MVP; possible later).
- ❌ No mobile app.
- ❌ No legal advice or guaranteed removal SLAs.

---

## 6. Measurable Success Metrics (Phase C, 10-broker slice)

| Metric | Target |
|---|---|
| Offline eval suite passes | 100% (all 10 broker specs pass fixture tests before any live run) |
| `pause_for_human` coverage | 100% of CAPTCHA and final-submit steps gated |
| False "confirmed_removed" rate | 0% — state only transitions on verified before/after evidence |
| Ledger integrity | Every audit row hash-verifies; tampering surfaces `firstBrokenId` |
| PII exfiltration tests | 0 bytes of PII in network logs, error logs, or analytics |
| Vault encrypt/decrypt round-trip | Passes deterministic test with known fixture |
| UI end-to-end (`pnpm e2e`) | Phase B lifecycle + Phase C accountability (ledger/dossier/notice/due-queue) green against local mock brokers — zero PII in browser console and server logs |
| Drift canary | Runs on demand (`pnpm drift`); never blocks a gate |
| Cold start time | < 5 seconds to dashboard on a modern laptop |
