# Product Roadmap

**Date:** 2026-12-02. Every item carries priority, expected impact, complexity, dependencies, acceptance criteria, required tests and whether it needs a security review.

**Guiding rule:** the product already proves it can be honest. The roadmap's job is to make it *useful* without making it dishonest.

---

## Stage 1 — Foundation (weeks 0–6)

**Goal:** close the security debt, then make "confirmed" mean confirmed.

| # | Item | Priority | Impact | Cx | Depends on |
|---|---|---|---|---|---|
| 1.1 | SRI + Trusted Types + `frame-ancestors` lockdown | P0 | Removes the only silent total-compromise path | S | — |
| 1.2 | Cryptographic erasure + WAL/backup deletion policy | P0 | Makes the deletion promise true | M | — |
| 1.3 | Ledger v7: bind entry `id` into the hash pre-image | P0 | Closes the last integrity gap | M | 1.2 migration discipline |
| 1.4 | `security.txt` + public security page + disclosure SLA | P1 | First assurance signal | S | 1.1 |
| 1.5 | **Independent after-state verification (P1-3)** | P1 | Turns the thesis into fact | L | 1.1 |
| 1.6 | Catalog freshness job (`last_verified`, CI staleness gate) | P1 | Stops the "verified" label decaying | M | — |

**Security review required:** 1.1, 1.2, 1.3, 1.5.
**Tests:** header assertions; post-delete raw-byte grep; v6 fixture still verifying; probe-finds-record must block `confirmed_removed`; CI fails on a 46-day-old catalogue row.
**Definition of done for Stage 1:** a user can mark a broker removed only when a device-side probe agrees, the ledger binds every field, deletion is documented and destructive, and no asset ships without SRI.

---

## Stage 2 — Competitive parity (weeks 6–20)

**Goal:** a normal person can get value without knowing anything in advance.

| # | Item | Priority | Impact | Cx | Depends on |
|---|---|---|---|---|---|
| 2.1 | Discovery spike: read-only device-side scan of **10** brokers | P1 | Proves or kills the whole consumer thesis | L | 1.1, 1.6 |
| 2.2 | Broker coverage → **150 live targets**, dated | P1 | Credible next to 152 (EasyOptOuts) | M | 1.6 |
| 2.3 | Guided submission flow (prefilled, deep-linked, statutory citation) | P1 | Completes the journey without automation risk | L | 2.1 |
| 2.4 | Client-side broker-reply parser (forward the email → advance state) | P1 | Broker's own words become evidence | M | 1.3 |
| 2.5 | Billing + entitlement gate (single plan) | P1 | First revenue | M | 2.1 |
| 2.6 | Onboarding rewrite: outcome first, cryptography one click deeper | P2 | Conversion | S | — |
| 2.7 | Accessibility audit (axe) + fixes | P2 | Removes an unquantified legal and UX risk | M | — |

**Go/no-go gate after 2.1:** if fewer than 5 of 10 brokers yield a true exposure in under 3 minutes with <5% false positives, **do not build 2.3–2.5**. Re-scope to the legal/advocacy buyer, where the dossier alone has value.
**Security review required:** 2.1 (third-party page injection), 2.4 (untrusted email parsing), 2.5 (payment webhooks).

---

## Stage 3 — Differentiation (months 5–9)

**Goal:** ship what nobody else can.

| # | Item | Priority | Impact | Cx |
|---|---|---|---|---|
| 3.1 | Portable signed dossier + read-only share link | P3 | The category's only third-party-verifiable package | M |
| 3.2 | Threat-modelled prioritisation (risk-tiered per person) | P3 | Cuts noise; Kanary proves willingness to pay | L |
| 3.3 | Jurisdiction packs (one state statute + GDPR Art. 17 to start) | P3 | Escalation without a lawyer | M |
| 3.4 | Household vaults (separate keys, one bill) | P2 | Retention and family pricing | L |
| 3.5 | Public verification API (verify a claim, not a person) | P3 | New distribution channel | L |
| 3.6 | Penetration test + public summary | P1 | Converts architecture into assurance | M (cost) |

**Security review required:** all of 3.1–3.5. 3.5 needs an abuse model (an API that confirms "this person had a removal" leaks the fact of membership).

---

## Stage 4 — Scale (months 9–18)

**Goal:** only after Stages 1–3 have paying users.

| # | Item | Priority | Cx | Note |
|---|---|---|---|---|
| 4.1 | Second jurisdiction (UK or Canada) | P3 | XL | Requires local ops and legal review, not code |
| 4.2 | SOC 2 Type I, then II | P1 | L | Only when enterprise pipeline justifies cost |
| 4.3 | Enterprise console (seats, no admin visibility into vaults) | P3 | XL | The privacy architecture is the sales pitch |
| 4.4 | Native mobile shell | P4 | L | Only if web retention proves it |
| 4.5 | Partner integration for actual submission (API, not scraping) | P3 | XL | Buy the operation, keep the proof |

**Refuse permanently:** in-house CAPTCHA solving, server-side PII, credential custody, power-of-attorney automation.

---

## Calendar

### First 7 days
- 1.1 SRI + Trusted Types + `frame-ancestors` (P0)
- 1.4 `security.txt` + security page (P1, 2 hours)
- 1.6 `last_verified` field + CI staleness gate (P1)
- Write `docs/audit-2026-12/` into the repo and commit (done in this audit)
- **Acceptance:** production build has zero inline scripts; every asset carries `integrity`; CI fails on a stale catalogue row.

### First 30 days
- 1.2 cryptographic erasure + runbook
- 1.3 ledger v7 migration
- 2.6 onboarding rewrite
- Start 1.5 probe design against 3 brokers (read-only)
- **Acceptance:** deletion leaves no envelope bytes; v6 vaults still verify; a rewritten `id` fails; 3 brokers probe successfully.

### First 60 days
- 1.5 verification shipped for the probing subset
- 2.1 discovery spike complete on 10 brokers
- 2.2 catalogue at 100 live targets with freshness
- **Gate:** the 5-of-10 go/no-go above.
- **Acceptance:** `confirmed_removed` requires a probe; a user with no prior knowledge sees ≥5 true exposures.

### First 90 days
- 2.3 guided submission
- 2.4 reply parser for the top 10 broker formats
- 2.5 billing (single plan)
- 2.7 accessibility fixes
- **Acceptance:** found → submitted → probe-verified removal in one flow; a subscriber is enforced server-side; axe clean.

### Six months
- 150 brokers, 40 discoverable
- 3.1 shareable dossier
- 3.4 household vaults
- 3.6 pen test
- Measured precision/recall published from real usage (aggregate, no PII)
- **Acceptance:** a third party can verify a dossier without a GhostLedger account; published precision >90% on a held-out sample.

### Twelve months
- 3.2 threat-modelled prioritisation
- 3.3 one jurisdiction pack
- 4.2 SOC 2 Type I
- Decision point on international expansion, based on paid demand not ambition
- **Acceptance:** paying customers in two segments (consumer + legal/advocacy), retention measured, unit economics known per removal.

---

## Quick wins vs architectural investments

**Quick wins (≤3 days each):** 1.1, 1.4, 1.6, 2.6, the `security:scan` DOM-sink gate, removing the retired PII columns from the `users` CREATE statement.
**Architectural (weeks, and they change the product):** 1.5 verification, 2.1 discovery, 2.3 submission, 3.4 household vaults, 4.5 partner submission.

Put the quick wins in this week. Do not start 2.1 before 1.1 ships — discovery injects third-party content into the page that holds the vault key.

## What would make me stop

- Discovery yield <50% on the 10-broker spike (the Phase 3 lesson repeating).
- Probe success <50% (if brokers block read-only checks, verification is not buildable device-side, and the thesis needs a partner).
- No willingness to pay above $5/mo for proof without removal.
