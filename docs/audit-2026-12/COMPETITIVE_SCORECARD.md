# Competitive Scorecard

**Access date:** 2026-12-02. Scores are 0–10. A score of 5 means "credible mid-market capability"; 1 means "essentially absent"; 9–10 is reserved for something independently demonstrated.

## Method

Each dimension is scored from the evidence in `COMPETITOR_RESEARCH.md` and `COMPETITIVE_FEATURE_MATRIX.md`, then weighted. Where a vendor publishes a capability but no mechanism, the score caps at 6. Where an independent test contradicts a vendor claim, the test wins and the score is marked `P` (provisional) because the test cohort is small.

Two distortions are stated up front rather than hidden in weights:

1. **45% of the weight measures work GhostLedger deliberately does not do** (discovery, effectiveness, coverage, automation). It will therefore rank low, and that is a correct measurement of *this market*, not of *this product's quality*.
2. **No competitor can be scored on zero-knowledge** because none claims it. Security weight rewards controls, not architecture.

## Scores

| Dimension | Wt | GL | DM | IN | OP | PD | EO | DDG | PB | AU | KA | OR |
|---|---|---|---|---|---|---|---|---|---|---|---|---|
| Data discovery | 10% | 1 | 9 | 7 | 9 | 6 | 6 | 6 | 9 | 7 | 8 | 8 |
| Removal effectiveness | 15% | 1 | 8 | **8.5P** | 8.5P | 5P | 8P | 6 | 5P | 6 | 3P | 6P |
| Broker coverage | 10% | 2 | **10** | 7 | 9 | 5 | 5 | 3 | 9 | 7 | 7 | 8 |
| Verification & monitoring | 10% | 5 | 8 | 6 | **10** | 4 | 4 | 5 | 6 | 5 | 8 | 3 |
| Automation | 10% | 1 | 9 | 9 | 9 | 5 | **10** | 8 | 8 | 8 | 6 | 9 |
| Security architecture | 15% | **9** | 7 | 7 | 8 | 3 | 5 | 8 | 9 | 7 | 7 | 5 |
| Privacy by design | 10% | **9** | 2 | 3 | 4 | 4 | 8 | 9 | 6 | 2 | 5 | 1 |
| UX and usability | 5% | 5 | 7 | 7.5 | 7 | 5 | 5 | 5 | 5 | 6 | 7 | 6 |
| Pricing and value | 5% | 1 | 3 | 8 | 4 | 7 | **10** | 9 | 3 | 7 | 3 | 7 |
| Scalability & integrations | 5% | 2 | 6 | 7 | 8 | 2 | 4 | 8 | 7 | **9** | 6 | 8 |
| International readiness | 5% | 2 | 7 | **8** | 6 | 1 | 1 | 3 | 4 | 5 | 4 | 3 |

`P` = provisional: the score rests on one small independent study (n=71) or a single hands-on test.

## Weighted totals

| Rank | Vendor | Score | Confidence | One-line justification |
|---|---|---|---|---|
| 1 | **Optery** | **7.83** | HIGH | Best proof mechanism in the market (screenshots + live deep links), 615+ sites, SOC 2, 30-day published SLA. Expensive, but it does what it claims visibly. |
| 2 | **DeleteMe** | **7.20** | HIGH | 969 brokers, human verification commitment, SOC 2 + ISO 27001, enterprise credibility. Priced high; no peer-reviewed removal rate. |
| 3 | **Incogni** | **7.05** | HIGH | The only peer-reviewed removal rate (76.6%), cheapest for families, clean contract. Narrower coverage, electronic-only. |
| 4 | **Privacy Bee** | **6.85** | MED | Best security engineering and widest categories, undercut by a 336-vs-1,386 default gap and "Completed ≠ removed". |
| 5 | **DuckDuckGo** | **6.45** | HIGH | The strongest privacy architecture in market and a $99.99 bundle, but 68 brokers, US-only, single device. |
| 6 | **EasyOptOuts** | **6.25** | HIGH | Unbeatable price/effectiveness and minimal data intake; no human layer, no PeopleConnect, 4-month cycle. |
| 7 | **Aura** | **6.20** | HIGH | Best bundle and distribution; removal is its weakest component and it shares contact data across brands. |
| 8 | **Kanary** | **5.90** | HIGH | Best escalation machinery and per-result proof, but the worst measured removal rate (23.4%) at the second-highest price. |
| 9 | **OneRep** | **5.75** | MED | Broad non-public coverage and a real API, undermined by a founder who built the brokers, unverifiable removals and adtech sharing. |
| 10 | **PrivacyDuck** | **4.35** | LOW | Genuine household pricing and a named human, but no proof of work, no legal instrument, and a self-contradicting storefront. |
| 11 | **GhostLedger** | **3.80** | HIGH | The best security and evidence *architecture* in the set, attached to no removal capability. It scores last because 45% of the weight measures work it does not perform. |

## Category winners

| Category | Winner | Runner-up | Note |
|---|---|---|---|
| Data discovery | **DeleteMe** / Privacy Bee (tie) | Optery | Privacy Bee covers more *categories*; DeleteMe's list is dated and verifiable. |
| Removal effectiveness | **Incogni** (76.6%, peer-reviewed) | Optery (68% in Consumer Reports 2024) | Only two numbers in the market rest on independent testing. |
| Broker coverage | **DeleteMe** (969, 69.7% exclusive) | Optery (615+) | Compare lists, never marketing counts. |
| Verification & monitoring | **Optery** | DeleteMe / Kanary | Optery is the only vendor whose proof survives a third party clicking it. |
| Automation | **EasyOptOuts** (100%) | Optery / OneRep / Incogni | Automation is a cost lever, not a quality signal. |
| Security architecture | **GhostLedger** (architecture) / **Privacy Bee** (attested) | Optery | Different questions: who *can* read your data vs who has passed an audit. |
| Privacy by design | **GhostLedger** / **DuckDuckGo** (tie) | EasyOptOuts | Both keep PII off the vendor's servers; DDG's is proven in production at scale. |
| UX and usability | **Incogni** | DeleteMe / Kanary | |
| Pricing and value | **EasyOptOuts** ($19.99/yr) | DuckDuckGo ($99.99 bundle) | |
| Scalability & integrations | **Aura** | Optery / OneRep | |
| International readiness | **Incogni** (20+ countries) | DeleteMe | |

## Sensitivity: what if we weight the scorecard toward what GhostLedger sells?

Re-weighting to security 30%, privacy 20%, verification 20%, effectiveness 10%, discovery/coverage/automation 5% each, UX/pricing/scale/international 1–2%:

| Vendor | Trust-weighted score |
|---|---|
| Optery | **7.72** |
| Privacy Bee | 7.14 |
| DuckDuckGo | 6.95 |
| DeleteMe | 6.60 |
| **GhostLedger** | **5.95** |

**This is the most important number in the document.** Even on a scale built to favour GhostLedger, it loses to Optery — because Optery's verification score is 10 and GhostLedger's is 5.

GhostLedger verifies **that the user filed something**, not **that the record is gone**. In a category whose entire product is "is it gone?", that is not yet proof. The gap is one capability, not a rewrite: an independent probe of the broker page that produces a signed, timestamped `after` state the user did not author.

If that capability existed, and coverage reached ~150 brokers with discovery from a user-authorised device-side scan, the trust-weighted score projects to **~8.4** — first place — while the default-weight score would still only reach ~5.6. The product's ceiling depends on which game it chooses to play.

## Biggest performance gaps (ranked by weight × distance to leader)

| # | Gap | Weight | Distance | Closing action |
|---|---|---|---|---|
| 1 | Removal execution | 15% | 1 vs 8.5 | Integrate, don't build: partner or device-side assist |
| 2 | Discovery | 10% | 1 vs 9 | Device-side scan of a curated broker set |
| 3 | Broker coverage | 10% | 2 vs 10 | Grow catalogue to 150+ with freshness pipeline |
| 4 | Automation | 10% | 1 vs 10 | Same work as #1 |
| 5 | Verification | 10% | 5 vs 10 | Independent after-state capture |
| 6 | International | 5% | 2 vs 8 | Defer; requires jurisdictional ops, not code |

## Confidence statement

- **HIGH:** rankings 1–3, 5–8, and 11. Prices, coverage and security controls were read from primary sources on the access date.
- **MED:** Privacy Bee and OneRep, where the decisive facts (default-monitoring gap; current Nuwber ownership) rest on secondary reporting or a contradicted vendor statement.
- **LOW:** PrivacyDuck, where the vendor's own pages disagree with each other.
- **Not scored:** subscriber counts, churn, gross margin, actual support quality, and accessibility for any vendor. None is published or testable at this distance.
