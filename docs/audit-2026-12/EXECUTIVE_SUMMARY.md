# Executive Summary — GhostLedger vs. the personal-data-removal market

**Audit date:** 2026-12-02 · **Commit:** `2d2c078` · **Auditor gates re-run:** `npm test` 433/433 pass, `npm run lint` clean, `npm run security:scan` clean, `npm run build` clean (760 KB assets).
**Competitor data accessed:** 2026-12-02. Confidence: HIGH / MED / LOW as marked.

---

## Where this project stands today

**GhostLedger is not a competitor to the ten companies audited. It is a different product that shares a subject.**

The ten sell *removal*. GhostLedger sells *a record of removal*. It has no discovery, no submission and no way to check a broker. Its own live spike was **0/5** and `docs/PIVOT-MEMO.md` says so plainly.

What it does have is, on the evidence, the best security and evidence architecture in the category:

- Server stores **zero plaintext PII** — verified in source, not just claimed.
- Independent KDF parameters for password and recovery key, with an upgrade path.
- A state machine that **refuses** `confirmed_removed` without a hash-valid artefact captured after submission.
- A hash-chained audit ledger and a `%PDF-1.4` dossier with embedded before/after evidence.
- No telemetry, no analytics, no ad pixels, no third-party processors beyond SMTP and HIBP.
- No power of attorney, no broker account creation, no credential custody.

On the requested weighted scorecard it ranks **11th of 11 with 3.80/10**. That number is correct and it is also misleading: 45% of the weighting measures work GhostLedger deliberately does not do. On a trust-weighted scale it still ranks **5th at 5.95**, behind Optery — because Optery can prove a removal and GhostLedger can only prove that the user filed a form. **That gap is the entire business problem.**

## Which competitor is strongest

**Optery — 7.83/10.** It is the only vendor whose proof survives a third party clicking it: before/after screenshots plus a live deep link to the broker page, a patent on the mechanism, a published 30-day operational SLA, SOC 2 Type II since 2022, and honest disclosure of what it cannot verify. It is expensive ($390/yr entry for the useful tier) and gated, but it is the only one that does what it says visibly.

Behind it: **DeleteMe** (7.20) for coverage and enterprise compliance, **Incogni** (7.05) for measured effectiveness and price.

## Strongest by category

| Category | Winner |
|---|---|
| Discovery | DeleteMe / Privacy Bee |
| Removal effectiveness | **Incogni** — 76.6%, the only peer-reviewed number |
| Broker coverage | **DeleteMe** — 969, 69.7% exclusive |
| Verification | **Optery** |
| Automation | **EasyOptOuts** — 100% |
| Security architecture | **GhostLedger** (design) / **Privacy Bee** (attested) |
| Privacy by design | **GhostLedger / DuckDuckGo** (tie) |
| UX | **Incogni** |
| Value | **EasyOptOuts** — $19.99/yr |
| Scalability | **Aura** |
| International | **Incogni** — 20+ countries |

## Where this project is genuinely better

1. **Nobody can read your data.** Not by policy — by architecture. DeleteMe and Incogni admit in their terms that identifiers go to brokers in the clear. Aura shares contact data across its brands. OneRep's founder built the brokers. Only DuckDuckGo matches the property, and it does so for 68 US brokers.
2. **No competitor enforces evidence.** Privacy Bee's "Completed" includes *unresponsive* and *did not match*. OneRep's non-public removals are permanently unverifiable. GhostLedger's dashboard structurally cannot overstate.
3. **The smallest blast radius in the category.** No power of attorney, no account creation in your name, no server-side PII to breach, subpoena or leak.
4. **The dossier.** A verifiable, portable, hash-stamped case file with statutory deadlines. Kanary comes closest; nobody else is close.
5. **Honesty as an operating practice.** The pivot memo recording a 0/5 failure is more valuable than any feature in this report.

## Where it is weaker

1. **No discovery.** The user must already know where they are exposed. This alone blocks the consumer market.
2. **No removal.** The product stops one step before the thing people pay for.
3. **Verification is not independent.** It validates the user's screenshot, not the broker's state.
4. **Coverage: 67 verified, US-only, static.** Against 969.
5. **No assurance.** No pen test, no SOC 2, no security.txt, no vulnerability disclosure. Every major competitor has at least one.
6. **No commercial layer.** No billing, no plan, no price.
7. **Zero-defence browser runtime.** No SRI, no Trusted Types, and `frame-ancestors` still admits `*.google.com`.

## Five biggest opportunities

1. **Independent after-state verification** — probe the broker, not the user's screenshot. One capability, and the thesis becomes true. (Highest leverage in the report.)
2. **Portable signed dossier** — hand a lawyer or regulator a package they can verify without trusting you. Nobody has it.
3. **Device-side discovery** — the missing consumer hook, and the only version that preserves the architecture.
4. **The high-risk-person market** — domestic-abuse survivors, journalists, activists. They need zero-knowledge, they are under-served, and the operator-cannot-leak property is uniquely valuable to them.
5. **The verification API** — sell proof to the tools advocates already use. New category, no incumbent.

## Five biggest risks

1. **Discovery fails again** (base rate 0/5). If brokers block device-side scanning, the consumer thesis dies and only the legal/advocacy niche survives.
2. **The browser is the trust boundary and it is under-defended.** One XSS or malicious dependency is total, silent, unrecoverable compromise.
3. **A privacy-first product with no removal is a hard sell.** The market has been trained to buy outcomes.
4. **DuckDuckGo already owns "private removal"** at $8.33/mo bundled, with 100M+ users and zero CAC. "We're the private one" is taken.
5. **Trust is fragile and asymmetric.** One overclaim — "100 brokers" implying removal, a "confirmed" badge without a probe — and the honesty that differentiates the product is gone.

## What to build next

**In order, and nothing else:**

1. **This week:** SRI + Trusted Types + `frame-ancestors` lockdown; `security.txt`; `last_verified` on every catalogue row with a CI staleness gate.
2. **Next 30 days:** cryptographic erasure with a deletion receipt; ledger v7 binding the entry `id`; onboarding rewritten around exposure instead of cryptography.
3. **Next 60 days:** independent after-state verification on 3 brokers, then 10; a read-only discovery spike on 10 brokers.
4. **Next 90 days:** guided submission with prefilled statutory notices; a client-side broker-reply parser; one paid plan.
5. **If and only if the discovery spike yields ≥5 true exposures in 3 minutes with <5% false positives:** scale discovery to 40 brokers and the catalogue to 150.

## What to avoid building

- **In-house CAPTCHA-solving automation.** It is the one capability that forces server-side PII, third-party solver contracts and an adversarial relationship with every broker. It is also the reason DeleteMe needs a power of attorney and GhostLedger does not.
- **Server-side plaintext, for any feature**, including "smart matching" or an AI assistant. One commit converts the only durable moat into a liability.
- **Recovery-key escrow.** Convenience recovery through the operator destroys the subpoena answer.
- **Analytics, session replay, or any telemetry SDK.** In this product, telemetry is a breach.
- **Feature-parity chasing.** 969 brokers and an insurance bundle is a funding contest with a worse hand.
- **An "Exposure Score"** that cannot be explained in one sentence, and any gamification. The users include people in danger.

## What it would realistically take to be a category leader

Three different answers, depending on which category:

| Ambition | What it takes | Realistic? |
|---|---|---|
| **Largest remover** (DeleteMe's position) | 500+ brokers, 24/7 human ops, PoA framework, SOC 2 + ISO, enterprise sales, 12–24 months, $5–15M | **No.** Wrong hand, and it destroys the privacy model. |
| **Best consumer privacy product** (Optery's position) | Device-side discovery at 150 brokers, independent verification, native apps, 18–24 months, $2–5M | **Possible**, and the verification angle would make it better than Optery. |
| **The verification layer** (unoccupied) | Verification + discovery at 40 brokers + dossier + API, 9–12 months, $300k–800k, 12k–50k paying users for $1M ARR | **Yes.** High margin, defensible, and the only position where the existing architecture is an advantage rather than a handicap. |

**Recommendation:** pursue the third, with the second as the 18–24 month destination if discovery and verification land. Do not attempt the first.

## Methodology and confidence

Primary sources (official pricing, coverage, terms, privacy and security pages) read on 2026-12-02; independent hands-on tests and peer-reviewed work second; affiliate comparison sites excluded as evidence. The single most load-bearing source — He et al., *Measuring the Accuracy and Effectiveness of PII Removal Services*, PETS 2025 (arXiv:2505.06989) — was re-read directly by the auditor: **48.2%** of found records removed, **41.1%** of identified records actually about the user.

- **HIGH:** all GhostLedger findings (source-verified, gates re-run), prices and coverage for all ten vendors, competitor security attestations, the Optery/DeleteMe/Incogni rankings.
- **MED:** Privacy Bee's default-monitoring gap, OneRep's current Nuwber ownership (contradicted vendor statement), any removal rate resting on a single small study.
- **LOW:** PrivacyDuck (self-contradicting site), award claims (publisher pages blocked), subscriber counts (none published anywhere).

**Known gaps in this audit:** no hands-on subscription was purchased; no automated accessibility run; no backup/restore drill executed; subscriber, churn and margin data are unavailable for every vendor including GhostLedger's future self.

---

## The one paragraph

GhostLedger has built the most trustworthy *record* in a market that sells *removal* and cannot prove it. The market's own best evidence says its vendors remove about half of what they find and misidentify about six in ten records. GhostLedger's architecture makes that kind of overstatement structurally impossible — and then stops one step short of the outcome that would make the claim matter. Add independent verification, keep the vault closed, refuse the automation that would open it, and this becomes the only product in the category whose "removed" means removed. That is a smaller business than DeleteMe and a far more defensible one.
