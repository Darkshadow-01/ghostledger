# Product Gap Analysis

**Date:** 2026-12-02. Priorities are assigned by user harm and competitive consequence, not by implementation interest.

- **P0** — critical security or data-integrity issue. Fix before any commercial launch.
- **P1** — essential competitive capability. Without it there is no product to sell.
- **P2** — important product improvement. Needed for retention and trust at scale.
- **P3** — differentiation and growth.
- **P4** — nice-to-have.

Complexity: **S** < 1 day · **M** 1–5 days · **L** 2–6 weeks · **XL** > 6 weeks.

---

## P0 — fix first, non-negotiable

### P0-1 · Browser trust boundary is under-defended
- **Current:** CSP `default-src 'self'`, `object-src 'none'`, `base-uri 'self'` (`server/security.ts:255`). No SRI, no Trusted Types. `frame-ancestors` allows `https://*.google.com` and `https://*.googleusercontent.com` (`:266`).
- **Benchmark:** no competitor is better; all consumer privacy apps share the flaw. This is an industry-wide gap, which makes closing it a differentiator, not just hygiene.
- **User impact:** one malicious dependency or XSS = permanent, silent, total vault disclosure.
- **Business impact:** a single incident ends the company; there is no "rotate the credential" recovery.
- **Security impact:** this is the only path that defeats the core promise.
- **Solution:** add SRI to every built asset, enable `require-trusted-types-for 'script'`, remove Google domains from `frame-ancestors` in production, add `Permissions-Policy` hardening, and make `security:scan` fail on `innerHTML`/`eval` outside an allowlist.
- **Files:** `server/security.ts`, `vite.config.ts`, `index.html`, `server/scan.ts`.
- **Dependencies:** none.
- **Complexity:** S.
- **Tests:** extend `server/security.test.ts` to assert the exact header values; add a build-output test that every script/link tag carries an `integrity` attribute.
- **Acceptance:** a production build serves zero inline scripts, every asset has SRI, `frame-ancestors 'none'` in production (or a single explicit origin), Trusted Types enforced, and `security:scan` fails on a deliberately injected `innerHTML`.

### P0-2 · Deletion is a cascade, not cryptographic erasure
- **Current:** `DELETE /api/account` cascades DB rows. No key destruction, no WAL checkpoint/truncate, no backup-remnant statement.
- **Benchmark:** Optery — "all account information immediately deleted; backups cleared within 7 days". EasyOptOuts — 7-day encrypted backups, 30-day logs. Both are more specific than GhostLedger's own documentation.
- **User impact:** a user who deletes their account cannot know the envelope is unrecoverable.
- **Business impact:** contradicts the central marketing claim; a journalist or lawyer will ask.
- **Security impact:** medium — ciphertext without a key is safe *if* the key is genuinely destroyed.
- **Solution:** on delete, overwrite the envelope with random bytes before the row is removed, `PRAGMA wal_checkpoint(TRUNCATE)`, `VACUUM`, document backup retention and a purge job, and add a "deletion receipt" (timestamp + hash) the user can keep.
- **Files:** `server.ts` (delete route), `server/db.ts`, `docs/`.
- **Dependencies:** none.
- **Complexity:** M.
- **Tests:** `server/db-retention.test.ts` extension asserting post-delete raw-byte grep finds no envelope material; a restore-from-backup test proving the backup ages out.
- **Acceptance:** after deletion, the DB file contains no row, no WAL frame and no free-page remnant of the envelope; the documented retention window is ≤7 days; the receipt verifies.

### P0-3 · Ledger entry `id` is unbound in the hash pre-image
- **Current:** documented residual gap (`THREAT_MODEL.md`), pinned by `src/lib/ledger-chain.test.ts`. Contents cannot be forged, but an entry's label can be rewritten.
- **Benchmark:** no competitor has a hash-chained ledger at all, so this is an internal bar, not a competitive one.
- **User impact:** low in practice; high in a legal dispute where the label identifies *which* broker a claim refers to.
- **Business impact:** undermines the "every claim is verifiable" promise under cross-examination.
- **Solution:** v7 vault migration that includes `id` in the pre-image, with a version field so old chains still verify under v6 rules.
- **Files:** `src/lib/ledger-chain.ts`, `src/lib/account-vault.ts` (migration), `src/types/ghostledger.ts`.
- **Dependencies:** P0-2's migration discipline.
- **Complexity:** M.
- **Tests:** red test that rewrites an `id` and expects rejection; a v6 fixture that must still verify.
- **Acceptance:** rewritten `id` fails verification; pre-migration vaults verify under v6 rules and migrate on next unlock.

---

## P1 — the product does not exist commercially without these

### P1-1 · No discovery: the user must already know where they are exposed
- **Current:** HIBP breach lookup only. No broker scan. `ExposureView` asks the user to paste results.
- **Benchmark:** every competitor scans. Even DuckDuckGo scans 68 brokers device-side.
- **User impact:** the core consumer question — "where am I?" — is unanswered. This is the single largest reason a normal person would not pay.
- **Business impact:** blocks all consumer positioning. Without discovery there is no onboarding, no "wow", no retention hook.
- **Security impact:** must be device-side or user-authorised to preserve zero-knowledge.
- **Solution:** a client-side scan of a curated, high-value broker set (start at 25–40) executed in the browser or the existing MV3 extension, with results written straight into the encrypted vault. No server involvement. Per-broker connectors must be **live-verified**, not fixture-tested — the Phase 3 lesson.
- **Files:** `extension/connectors/*`, `src/lib/matcher.ts`, `src/lib/exposure.ts`, `src/lib/sweep-queue.ts`.
- **Dependencies:** P1-4 (catalogue quality), P0-1 (XSS hardening, since connectors inject into third-party pages).
- **Complexity:** XL. This is the hardest item in the document and the one most likely to fail again. Treat the 0/5 spike as the base rate.
- **Tests:** per-connector live smoke against a recorded DOM snapshot; a false-positive corpus; a matcher precision gate ≥95% on the fixture set with an explicit "ambiguous → human" path.
- **Acceptance:** a user with no prior knowledge sees ≥5 true exposures in <3 minutes, each with a screenshot, and zero false positives marked `high`.

### P1-2 · No removal submission
- **Current:** self-service links only; the extension is hidden and non-functional live (0/5).
- **Benchmark:** 8 of 10 competitors submit automatically; 3 do it with humans.
- **User impact:** the product tells you what to do, then stops.
- **Business impact:** caps the price at "tool", not "service". Competitors charge 5–15× more for doing.
- **Solution (recommended): do not build a scraper.** Ship a **guided submission** flow (prefilled, deep-linked, per-broker instructions with the exact fields and the statutory citation) plus a **forwarded-confirmation parser** that reads broker replies client-side and advances the state machine with real broker evidence. Then, only if retention justifies it, add a partner API integration rather than in-house automation.
- **Files:** `src/components/BrokerDetailView.svelte`, `src/lib/state-machine.ts`, new `src/lib/response-parser.ts`.
- **Dependencies:** P1-3.
- **Complexity:** L (guided) / XL (automation).
- **Tests:** parser fixtures for the 10 highest-volume broker reply formats; state transitions only on parsed, hashable evidence.
- **Acceptance:** a user can go from `found` to `submitted` to `confirmed_removed` without leaving the product, and the confirmation is the broker's own words, hashed.

### P1-3 · Verification proves the user's paperwork, not the broker's state
- **Current:** `validateConfirmationEvidence` requires an `after_submit` artefact with a valid hash. It cannot distinguish a real removal confirmation from a self-authored screenshot.
- **Benchmark:** **Optery** — before/after screenshots plus a clickable deep link so anyone can check the broker page. **Kanary** — screenshots, links, reproducible steps. GhostLedger's evidence is *better structured* and *less independent*.
- **User impact:** the "confirmed" badge can be wrong.
- **Business impact:** this is the differentiation claim. If it is not true, there is no product thesis.
- **Solution:** an independent `after` capture — a device-side re-scan of the same broker/record that produces a signed, timestamped state the user did not author. Store both: user artefact and probe result. Show them separately; never merge them into one green tick.
- **Files:** `src/lib/evidence-pair.ts`, `src/lib/state-machine.ts`, `src/lib/matcher.ts`.
- **Dependencies:** P1-1 (the same connector machinery).
- **Complexity:** L.
- **Tests:** a probe that finds the record still present must block `confirmed_removed`; a probe that 404s must record `verified_absent` with timestamp; a probe failure must not silently pass.
- **Acceptance:** `confirmed_removed` requires a probe result no older than the evidence, and the ledger distinguishes `user_attested` from `probe_verified`.

### P1-4 · Coverage is 67 verified rows, US-only, with no freshness pipeline
- **Current:** static array in `src/lib/brokers.ts`; 67 verified / 33 retired; all `region: 'US'`.
- **Benchmark:** DeleteMe 969, Optery 615+, Aura 525+, Incogni 420+, EasyOptOuts 152 verified live.
- **User impact:** most of a real person's exposure is outside the set.
- **Business impact:** "100 brokers" reads as a rounding error next to 969.
- **Solution:** a catalogue freshness job — weekly HEAD/link-check of every `opt_out_url`, monthly content-hash check for the opt-out form's field set, automatic `retired` transition on failure, and a public "last verified" date per row. Coverage target: 150 live targets, still honestly scoped.
- **Files:** `src/lib/brokers.ts`, new `server/catalog-check.ts`, `tasks/`.
- **Dependencies:** none (does not require discovery).
- **Complexity:** M.
- **Tests:** a stale-entry test that fails CI when `last_verified` is older than 45 days; a link-check dry run against the top 25.
- **Acceptance:** every row carries `last_verified`; CI fails on staleness; the UI never shows a stale row as verified.

### P1-5 · There is no billing, plan or entitlement layer
- **Current:** none. No table, no provider, no gate.
- **Benchmark:** every competitor has a priced tier; the median entry point is ~$100/yr.
- **User impact:** nobody can buy it.
- **Business impact:** blocks revenue, which blocks everything else.
- **Solution:** the smallest thing that works — Stripe Checkout + a `subscriptions` table + one entitlement flag checked server-side on the routes that cost money (discovery runs, dossier exports). Do **not** build tiers until discovery exists.
- **Files:** `server.ts`, `server/db.ts` (migration), `src/components/ProfileView.svelte`.
- **Dependencies:** P1-1 (something worth paying for).
- **Complexity:** M.
- **Tests:** webhook idempotency, entitlement enforcement on the server (not the UI), grace period on failed payment.
- **Acceptance:** a user can subscribe, the flag survives restart, and a non-subscriber is refused server-side on the paid route.

### P1-6 · Zero independent security assurance
- **Current:** no pen test, no SOC 2, no published security page, no vulnerability disclosure policy.
- **Benchmark:** Privacy Bee (SOC 2 + ISO 27001), DeleteMe (SOC 2 + ISO + TX-RAMP), Optery (SOC 2), Incogni (SOC 2), OneRep (SOC 2), Aura (SOC 2 + ISO), Kanary (SOC 2 claimed).
- **User impact:** a cautious buyer cannot verify the claims.
- **Business impact:** blocks enterprise, legal and journalism markets — the three segments most likely to pay a premium for proof.
- **Solution (cheapest first):** publish `/.well-known/security.txt`, a security page with the actual architecture, a third-party penetration test with a public summary (not the full report), then SOC 2 Type I when revenue justifies it.
- **Files:** `src/components/LegalModal.svelte`, `docs/`, `public/`.
- **Dependencies:** P0-1.
- **Complexity:** S (disclosure) → L (SOC 2).
- **Tests:** none beyond a link/liveness check.
- **Acceptance:** a security researcher can find a disclosure channel and a stated response SLA in under 30 seconds.

---

## P2 — needed at scale

| ID | Gap | Current | Benchmark | Fix | Files | Cx | Acceptance |
|---|---|---|---|---|---|---|---|
| P2-1 | `server.ts` god module | 1,349 lines, 69 graph edges | n/a | Extract routes by domain into `server/routes/*`, keep `server.ts` as wiring only | `server.ts` → `server/routes/` | L | No file >400 lines; all 433 tests green |
| P2-2 | Accessibility unverified | ARIA present, no audit | many vendors ship apps, none publish WCAG | Run axe on every view, fix violations, publish a conformance statement | all components | M | axe: 0 critical/serious; keyboard-only path through signup→evidence→export |
| P2-3 | No passkeys | TOTP only | Privacy Bee passwordless + passkeys | Add WebAuthn as a second factor, keep TOTP as fallback | `server.ts`, `src/components/AuthViews.svelte` | M | Passkey enrol + sign-in; TOTP still works; recovery unaffected |
| P2-4 | Observability | `security_events` only | n/a | Structured logs with no PII, error aggregation, uptime + latency alerts, DB size alert | `server.ts`, new `server/obs.ts` | M | An induced 500 is visible within 60s without logging a vault field |
| P2-5 | Backup / DR | none documented | Optery 7-day purge; EOO 7-day backups | Encrypted nightly snapshot, quarterly restore drill, documented RPO/RTO | `docs/`, deploy config | M | A restore drill recovers a test account end to end |
| P2-6 | Onboarding sells crypto, not outcome | auth copy leads with "HttpOnly, scrypt, parameterized SQL" | competitors lead with "your data is out there" | Rewrite onboarding around exposure, keep the technical proof one click deeper | `AuthViews.svelte`, `ProfileOnboardingView.svelte` | S | A non-technical tester can state what the product does after 30s |
| P2-7 | Notifications are inert | "recheck due" email | Optery/Kanary alert on reappearance | Only possible with P1-1/P1-3; until then, keep the honest digest | `server/scheduler.ts` | S | Digest copy never implies the broker was checked |
| P2-8 | No household support | single-user schema | Aura 5 adults + kids; PrivacyDuck whole household | Multiple envelopes per paying account, each with its own passphrase | `server/db.ts`, `src/lib/account-vault.ts` | L | Two family members, separate keys, one billing relationship, neither can read the other |

## P3 — differentiation

| ID | Opportunity | Why it wins | Cx |
|---|---|---|---|
| P3-1 | **Portable signed dossier with a share link** | No competitor can hand a lawyer a verifiable, tamper-evident package. Kanary comes closest with per-result links but no chain. | M |
| P3-2 | **Client-side broker-reply parser** (forward the email, it advances state) | Turns the broker's own words into evidence without server-side PII. Optery does this server-side. | M |
| P3-3 | **Public API for integrations** (proof verification, not removal) | Optery and OneRep sell removal APIs; nobody sells a verification API. A journalistic or legal tool could verify a claim without seeing the data. | L |
| P3-4 | **Jurisdiction packs** (state statutes, GDPR Art. 17, PDPA, LGPD) | GhostLedger already computes deadlines; extend to citation-accurate notice templates per jurisdiction. Kanary escalates to AGs but only in the US. | M |
| P3-5 | **High-risk-person mode** (address confidentiality, AG escalation, duress wipe) | Kanary sells this at $500/yr; the zero-knowledge architecture is uniquely suited to it — the operator cannot leak what it cannot read. | L |
| P3-6 | **Search-engine delisting workflow** | Privacy Bee charges for it; most don't offer it. Pairs naturally with the dossier. | M |

## P4 — nice to have, and one to refuse

| ID | Item | Verdict |
|---|---|---|
| P4-1 | Native mobile app | Not yet. Responsive web first; the vault is already client-side. |
| P4-2 | Dark-web monitoring | Only as a client-side HIBP-style check. Server-side credential monitoring contradicts the model. |
| P4-3 | Insurance partnership | Attractive bundle economics (Aura proves it) but requires scale and an underwriter. |
| P4-4 | LLM/AI-assistant removal (Kanary does it) | **Refuse for now.** It implies prompt-based access to profile data; the security cost exceeds the marketing value. |
| P4-5 | In-house CAPTCHA-solving automation | **Refuse permanently.** It is the one capability that would force server-side PII, third-party solver contracts, and an adversarial relationship with every broker. |

---

## Sequencing logic

P0 items are security debt that becomes unrecoverable after launch. P1-1 and P1-3 are the product. P1-2 should be guided, not automated, until retention proves demand. P1-5 should wait for P1-1, or it will sell an empty box.

The single highest-leverage change in this document is **P1-3**: it is smaller than discovery, it uses machinery that will exist anyway, and it is the one thing that makes the differentiation claim literally true instead of merely well-argued.
