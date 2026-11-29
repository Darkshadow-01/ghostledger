GhostLedger — Long-Horizon Build Plan (Karpathy × Anthropic Method)
This replaces the linear 4-stage roadmap with a gate-based, empirically verified build program. The core idea of fusing the two methodologies:

Karpathy's discipline: Truth lives in running code, not docs. Build the narrowest possible vertical slice that actually works end-to-end, then generalize. Never write a framework before you've hand-built one ugly instance of it. Dogfood ruthlessly — you are user #1, and your own real PII is the test fixture.
Anthropic's discipline: Plan gates before code. Red-test → minimal fix → green. Tight, reviewable diffs. Characterization tests before touching anything. Every phase ends with a mechanical, falsifiable gate check — not a status meeting.
The existing roadmap's weakness is that it treats automation (the product's reason to exist) as one line item alongside UX polish. This plan reorders everything around one principle: reduce risk of irreversible mistakes first, earn truth second, build features third.

The North Star
Everything is measured against one metric the scorecard exposed:

Confirmed removals per user per month, with cryptographic proof.

GhostLedger ranks 11th/11 because it produces zero removals. It ranks 1st in security because the trust layer is done. The plan is therefore: stop polishing the ledger, start shipping verified removal throughput — without ever borrowing the honeypot architecture that makes incumbents structurally fragile.

Phase 0 — Ground Truth Lock-In (Days 1–3)
Purpose: You cannot red-test changes to code you haven't characterized. Before any diff, pin today's behavior.

Reproduce baseline on a clean checkout: npm test && npm run lint && npm run build — record exact counts (currently 42/42, 18 suites).
Write characterization tests capturing current observable behavior of the modules you're about to change: reset endpoint shape (yes, capture the current leaking response as a golden test), vault unlock round-trip, sign-in KDF upgrade path, state-machine transitions.
Write tasks/plan-stage1.md per the existing brief (plan gate — stop for approval).
Gate G0: Green suite runs from a cold clone on a second machine; golden tests pin current behavior; plan approved.

Karpathy rule applied: if a characterization test surprises you, that's not noise — that's an undocumented behavior you must understand before refactoring it.

Phase 1 — Stop the Bleeding (Days 3–10)
The two defects that make current claims dishonest. Smallest possible diffs.

Item	Minimal-fix shape	Red test first
Reset-token leak	server/mailer.ts interface + SMTP adapter + dev stub. Endpoint becomes: generate token → mail → { ok: true } unconditionally (even for unknown emails — constant-time-ish response shape).	Test asserts: (a) no resetToken/resetUrl in body, (b) response identical whether email exists or not, (c) token never appears in any log line (grep the logger in tests).
Plaintext PII migration v2	Transactional migration empties first_name/last_name/city/state columns after copying into a fresh client-encrypted re-wrap, or drops columns outright. Decision to make at plan gate: drop columns (cleaner, forces the copy through the unlock flow) vs empty-and-keep (gentler). Recommendation: drop. Dead columns are future vulnerabilities.	Test creates a v1 DB with seeded PII → migrates → asserts SELECT finds zero plaintext PII and vault still unlocks with the original recovery key.
Plus the copy reconciliation (DashboardView.svelte, LegalModal.svelte) — truthful wording shipped in the same diff as the migration, so claim and reality move together.

Gate G1 (mechanical): fresh test DB dumped and grep'd — zero PII strings in SQLite file bytes. Reset endpoint fuzzed with known and unknown emails returns byte-identical response shapes. Full suite green.

Kill criterion: if migration v2 risks vault-loss for real users (wrap/rewrap failure paths), freeze the rollout behind an opt-in until it's bulletproof — a data-loss bug here is unrecoverable by design. That's the cost of zero-knowledge; plan for it explicitly with a pre-migration mandatory vault ZIP export prompt.

Phase 2 — Verification Debt as Attack Surface (Days 8–14, parallel with Phase 1 tail)
The audit flagged the crown jewels as "implemented but not verified": the hash chain, the evidence gate, the legal-document generators. These aren't nice-to-have tests — pdf.ts and the ledger are what you'll hand a regulator. Adversarial suite:

state-machine.ts: tampered digest, wrong length, missing image, timestamp-before-submission, replayed evidence from another broker — every path must reject.
verifyLedgerChain: mutated entry, broken prev_hash, reordered rows, deleted middle entry — detect all, fail closed.
zip.ts: ZIP-slip (../../etc/passwd entry names), CRC-32 mismatch, malformed central directory.
pdf.ts: %PDF-1.4 magic bytes, offsets parse, statutory deadline arithmetic (CCPA 45 / GDPR 30 / PDPA 30 days) property-tested across dates including leap years and month boundaries.
notices.ts: snapshot-test generated legal text so accidental template drift is caught.
Gate G2: every module gets a dedicated test file with at least one mutation kill — i.e., you demonstrate the test fails when you intentionally corrupt the module. A test suite you've never seen fail is a test suite you can't trust.

Phase 3 — ATO Defense (Weeks 3–4)
TOTP MFA, session management, idle auto-lock. Dependency decision at plan gate — recommend minimal hand-rolled RFC 6238 on Node crypto (~40 lines, base32 + HOTP counter math) over otpauth: GhostLedger's entire brand is auditable minimalism, and you already depend on zero crypto libs beyond Node built-ins. Justify in the plan; if the hand-rolled version deviates from any published RFC 6238 test vector, switch to otpauth immediately. Test against the RFC's official vectors — that's the empirical loop.

Scope: user_mfa table (migration v3, transactional), enrollment + challenge UI, recovery codes (hashed, single-use, regenerate-on-use), GET/DELETE /api/auth/sessions, "sign out other devices," idle auto-lock timer clearing master key bytes from memory (overwrite, not just dereference — test with a heap snapshot assertion if feasible, otherwise document honestly).

Gate G3: e2e script: enroll TOTP → sign in requires code → wrong code rate-limited → recovery code consumed exactly once → revoked session actually can't authenticate (hit the API with the old cookie). Pass this on a temp DB or it doesn't ship.

Phase 4 — The Vertical Slice: ONE Broker, Fully Automated (Weeks 4–6)
This is the plan's biggest structural improvement over the original roadmap. The old plan says "build MV3 extension for top 25 sites." That's framework-first thinking. Karpathy's rule: build one complete, working, ugly thing first.

Pick FastPeopleSearch (high exposure, no aggressive CAPTCHA historically, representative email_verify flow). Build the smallest possible MV3 extension path for only it: discover → autofill → pause for human CAPTCHA (never bypass — the anti-goal stands) → capture before/after PNG → SHA-256 → feed the existing evidence gate → confirmed_removed recorded by the same state machine.

No connector DSL. No abstraction layer. No "automation framework." A dumb, working, single-site connector.

Gate G4: screen-recording of a real removal on your own name, producing a confirmed_removed state with hash-chained evidence — passing through the unchanged Phase 2 state machine. If the existing evidence gate accepts automated captures without modification, that proves the architecture thesis: the moat composes with automation. If it needs changes, that's the most valuable learning in the project.

Then — and only then — extract the selector DSL from 3 real implementations (add Whitepages, TruePeopleSearch). Generalize from 3 working examples, never from imagination.

Phase 5 — Breadth: 25 Brokers, the Extension MVP (Weeks 6–10)
Mechanical expansion using the pattern proven in Phase 4. Each connector ships with: contract test, dry-run fixture, and a real verified removal recording as acceptance evidence. Quarterly spec-health CI job (link checks, field-schema validation) to prevent pending_inspection rot from ever recurring — this is the structural fix for the credibility problem, not just a one-time audit.

Parallel: guided batch queue in PauseModal (this ships even before full automation — it's cheap and kills the worst UX complaint immediately), before/after evidence pairing, pending_inspection toggle, unified Risk Score. Ship UX polish in tiny increments interleaved, never as a big-bang redesign.

Gate G5: 25/25 connectors green on contract tests + ≥5 with documented real-world removals. Exposure Risk Score formula written in plain language on the UI itself (transparency is the brand).

Phase 6 — Rechecks, Alerts, and the Trust Moat (Weeks 10–14)
Scheduler + opt-in email alerts (built on the Phase 1 mailer — this is why ordering matters: no new dependency). Then the differentiators nobody can copy without rewriting their architecture:

Per-broker relay aliases that auto-parse email_verify confirmations — zero real-email exposure.
Statutory escalation automation: 1-click CCPA/GDPR/PDPA dispatch, 30/45-day countdowns, regulator dossier export — powered by already-built notices.ts/pdf.ts, now test-locked from Phase 2.
Gate G6: reappearing-listing simulation triggers alert end-to-end; escalation dossier for a deliberately stubborn broker (test against MyLife's documented stonewalling) renders as a valid PDF a regulator could actually act on.

Phase 7 — Monetization Gate (Month 4–5, conditional)
Do not build Stripe because the calendar says so. Anthropic-style gating: monetization unlocks only when a leading indicator is real — e.g., 25+ dogfood removals with evidence, or the first 10 external users completing week-2 retention. Payment (Stripe checkout, no card data stored, three tiers per the pricing doc) is a small diff when it finally happens; premature billing infra is a classic trap.

Phase 8 — Scale Horizon (Months 6–12, deliberately vague)
International packs, household vaults, Postgres/Redis option, Team console, SOC 2 Type II. No detailed planning yet — long-horizon precision beyond one gate is theater. Each of these gets its own Phase-0-style characterization and plan gate when its predecessor's gate opens it.

Sequencing Logic (why this order)
G0 truth-locked ──► G1 no lies ──► G2 moat verified ──► G3 vault unstealable
                                                            │
                              G4 one real removal ──────────┤
                                                            ▼
                              G5 25-connector breadth ──► G6 reclaims + escalations
                                                            ▼
                              G7 only if retention proven ──► G8 scale

Every later phase consumes a former phase's artifact: mailer (P1) → alerts (P6); state-machine tests (P2) → automated evidence (P4); connector pattern (P4) → breadth (P5); verified ledger (P2) → regulator dossiers (P6). Nothing depends on anything unbuilt.

Standing Anti-Goals (unchanged, enforced at every gate)
No CAPTCHA bypass, no Aura-style SSN/credit suite, no analytics/trackers, no vanity broker counts. Add one new rule: no new runtime dependency without a written justification paragraph in the plan gate — otpauth vs hand-rolled TOTP is the first instance of this policy.

Operating Cadence
Daily: red→green on the current single item. Weekly: full test / lint / build + e2e on temp DB. Per-phase: gate check recorded in a tasks/gates.md log with actual command outputs — the same empirical honesty the product demands of data brokers, applied to the build itself.
