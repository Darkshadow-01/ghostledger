# Competitor Research — ten platforms, evidence dossier

**Research date:** 2026-12-02. Every price is in USD unless stated, and is the annual-billed effective rate unless noted. Every claim carries a source and a confidence tag.

**Confidence:** `HIGH` = read directly on the vendor's primary page/policy on the access date, or a peer-reviewed paper. `MED` = credible secondary source or a vendor claim restated by an independent tester. `LOW` = vendor marketing that nothing independent corroborates, or a single contradictory source.

**Method and its limits.** Official pricing, coverage, terms and privacy pages first; independent hands-on tests second; affiliate comparison sites excluded as evidence (several are named where they are the only source, and discounted accordingly). Four researchers worked in parallel; I re-verified the single most load-bearing source myself (arXiv:2505.06989, abstract read 2026-12-02). Trustpilot, BBB, PCMag and Crunchbase blocked automated access, so complaint volumes and award claims are second-hand.

## The one independent study that matters

He, Snyder, Haddadi, Bustamante & Tyson, *Measuring the Accuracy and Effectiveness of PII Removal Services*, **PETS 2025** (arXiv:2505.06989, v3 2025-07-13). Participants bought real subscriptions from four commercial services and audited the results.

| Metric | Measured |
|---|---|
| Found records actually removed | **48.2%** |
| Identified records that were actually about the participant | **41.1%** |
| Worst service in cohort (Kanary) | 23.4% removed |
| Best service in cohort (Incogni) | 76.6% removed |

Read that second row again. **The category's identification layer is wrong more often than it is right.** Everything below should be read in that light: broker counts describe a target list, not outcomes.

---

## 1. DeleteMe (Abine, Inc.)

**Price:** $129/yr individual · $229 two · $329 four · Premium $180 (6 scans, 60 custom requests). International: UK £115, CA CA$172, AU AU$190, EU €125, BR R$670, SG S$177. `HIGH` (checkout config, 2026-12-02)
**Coverage:** **969 brokers**, list dated 2026-09-17. 69.7% of them exclusive to DeleteMe in the 2025 independent count (759 vs Incogni's 217). `HIGH`
**Mechanism:** human specialists + automation, filed under a **Limited Power of Attorney** that permits signing documents and creating accounts in your name. States it verifies data is gone *before* marking Removed. `MED` — the commitment is documented; no independent measurement exists.
**Security:** SOC 2 Type 2 since 2021, ISO 27001, TX-RAMP, AES-256 at rest, 24h SOC/MDR, pen tests, TrustShare portal. **Plaintext PII admitted in ToS** ("must be shared with data brokers"). No zero-knowledge claim. `HIGH`
**UX:** 7-day first report, quarterly thereafter; per-record "Is this you?" confirmation; public example report PDF. Prices are JS-only, which is real friction.
**Model:** 2010-founded, remote, consumer subscriptions + sales-led enterprise (government, judicial, healthcare, finance).
**Best at:** largest verifiable footprint; only vendor selling into regulated enterprise with a real compliance stack; human verification commitment.
**Weakest at:** price (1.7× Incogni for a family); refund only before the first report; no peer-reviewed removal rate.

## 2. Incogni (Incogni Inc., born in Surfshark)

**Price:** $95.88/yr Standard · $179.88 Unlimited · $191.88 Family (5) · $275.88 Family Unlimited. `HIGH` (2026-12-02; a 58%-off promo was live that week)
**Coverage:** **420+ claimed; 217 counted independently.** `HIGH`
**Mechanism:** fully automated electronic submission (email, API, forms). **Brokers requiring phone or post are skipped** — a documented, quiet coverage loss. E-signs an authorization mandate (explicitly *not* a PoA).
**Verification:** per-broker status; **does not show which PII was found per record**, so the user cannot audit the match. `HIGH`
**Security:** SOC 2 Type 2, EU infrastructure, EU–US DPF, optional 2FA; no ISO 27001. Plaintext PII admitted. `MED`
**UX:** per-broker status, Privacy Score, Exposure Scanner (Unlimited+), 24/7 chat, live phone on higher tiers, in-app cancellation.
**Model:** dual entity (Surfshark B.V. → Incogni Inc.), enterprise via Ironwall. Scale claims contradict (245M vs 800M requests on two of its own pages).
**Best at:** **the only peer-reviewed removal rate (76.6%)**; best price-per-broker; cleanest self-serve contract.
**Weakest at:** coverage breadth; electronic-only execution; users cannot see matched PII.

## 3. Optery

**Price:** Free scan · Core $390/yr · Extended $1,490/yr · Ultimate $2,490/yr · Family stacking up to 30% off. `HIGH` (2026-12-02; US strings decoded from split-font markup and cross-checked against the Canadian page)
**Coverage:** 375 / 550 / **615+** managed sites; 930+ with unlimited custom requests on Ultimate.
**Mechanism:** automated form fill, **CAPTCHA solving**, verification-link clicks, legal demands, AI/ML matching; humans (assigned Privacy Agent + monthly QA reviews) on Extended/Ultimate only. **Monthly** full re-submission — which is why the dashboard percentage can go *down*; Optery explains this publicly. `HIGH`
**Verification:** **before/after screenshots plus clickable deep links so you can check the broker page yourself**; patented (US11132415B1); disclosed caveat that private databases get no screenshot. `HIGH` — the strongest proof mechanism in the category.
**Security:** SOC 2 Type 2 since 2022, AWS KMS with annual rotation, zero-trust access broker, WAF, annual third-party pen test, 24×7 monitoring. No ISO 27001. Subprocessors include **OpenAI, Anthropic** and — notably — **Nord Security / UAB 360 IT / Netflow as affiliates**, while Nord owns competitor Incogni. `HIGH` on the disclosure, `MED` on the significance.
**Model:** YC-backed, 2020, Delaware C-corp. Business tier with SSO/SCIM, partner API, seat pricing.
**Best at:** verifiable evidence; published 30-day operational SLA; per-broker coverage transparency; cleanest legal authorization chain (Authorized Agent + optional Limited PoA).
**Weakest at:** price and tier gating (human QA and unlimited name variants start at $149/mo); no ongoing report on Core; undisclosed affiliate entanglement.

## 4. Privacy Bee

**Price:** Essentials ~$8/mo · Pro ~$16/mo · Signature ~$67/mo (`HIGH`, 2026-12-02). Signature has **no money-back guarantee**.
**Coverage:** 577 / 1,386 sources claimed. **Independent finding: default Pro monitors only 336 of 1,122 brokers (2 of 14 categories)** until the user expands the slider. `MED` — this is the single most important marketing-vs-delivery gap in the set.
**Mechanism:** automated opt-outs + US-based W2 "Global Response Team" for hostile brokers; LPoA optional. "Completed" includes *company unresponsive* and *data did not match* — so the dashboard metric users read as success is not removal. `MED`
**Verification:** screenshots claimed, but served from an unauthenticated public CDN URL. `MED`
**Security:** the most engineered in the category — SOC 2 Type II + ISO 27001, **passwordless-only** (email OTP, passkey, SSO; no password column), client-side key derivation, FIPS 140-3 Level 3 HSMs, hash-chained access ledger, published subprocessor list. `HIGH`
**Privacy:** no sale, but runs **server-side Google Ads/Meta conversion reporting with hashed contact data**, which sits awkwardly with the "we never touch ad tech" positioning.
**UX:** powerful but the heaviest onboarding measured — **42 manual confirmations** before removals start.
**Best at:** breadth of *categorised* coverage; search-engine de-indexing across Google/Bing/Yahoo/Yandex; account security engineering; human escalation; high-risk-person services (facial-recognition DB removal, geofenced security zones).
**Weakest at:** marketed vs delivered coverage; "completed" semantics; price without verified efficacy (~45% in one independent test) and no refund on the top tier.

## 5. Aura

**Price:** $12/$22/$32/mo (Individual/Couple/Family), Kids $10. Bundles removal with VPN, antivirus, password manager, credit monitoring and **$1M–$5M underwritten identity-theft insurance**. `HIGH`
**Coverage:** **525+** brokers, daily scans, public dated list including court-record aggregators and marketing vendors. Vendor caveats the list may be incomplete.
**Capability limits it admits:** cannot remove public/court records, dark-web data or social media; Google cleanup = user selects links. `HIGH`
**Security:** ISO 27001 + SOC 2 Type 2 claimed, encryption in transit/at rest. **But the privacy policy states it shares name, email and contact data with subsidiaries and affiliates — explicitly including Circle — to market collective products**, while the marketing page says it never sells data. `HIGH`
**Model:** **ASX-listed (AXQ)** after completing the Qoria acquisition 2026-07-17; >US$300M pro-forma ARR; ~32,000 school customers; MSP/reseller/Amazon/phone channels. This is the only player with genuine multi-channel reach.
**Best at:** bundle value per dollar; published dated broker list; underwritten insurance; distribution and capital; education footprint.
**Weakest at:** cross-brand data sharing; removal being the weakest component of its own bundle; phone-call refund friction.

## 6. EasyOptOuts

**Price:** **$19.99/yr**, single tier, annual only, no free scan, **150-day money-back**. PayPal only. US only. `HIGH`
**Coverage:** **137 direct + 15 state-law-conditional = 152 live targets**, 74 indirect, 226 names total — and it publishes the list split honestly into direct/conditional/indirect/unsupported. `HIGH`
**Mechanism:** 100% automated, no human touches routine removals. **No ID, no SSN, no power of attorney** — the smallest trust surface in the category. Explicitly refuses blind mass-mailing.
**Gaps it states:** PeopleConnect sites (TruthFinder, InstantCheckmate, Intelius, USSearch) are **unsupported** — a large share of high-traffic inventory.
**Cadence:** 3 passes/year (every 4 months), no continuous monitoring.
**Security:** encryption at rest/in transit, backups 7 days, logs 30 days, biometric MFA for staff, passwordless email login, **zero analytics, zero ad pixels, no email open tracking**, Google Cloud US. No certifications. `HIGH`
**UX:** ~5 minutes, plain-language field explanations, emailed report, bare interface, email-only support.
**Best at:** price-to-effectiveness (Consumer Reports top-2; Privacy Guides measured 100%/84% on compatible brokers); data minimisation; the 150-day guarantee; honest tiered site list; business seats at the same $19.99.
**Weakest at:** no human/manual removals, no PeopleConnect, 4-month re-exposure window, thin product, no app, no breach monitoring.

## 7. DuckDuckGo Privacy Pro

**Price:** the single $9.99 bundle is gone. Now **Plus $9.99/mo or $99.99/yr** (VPN + PIR + identity restoration + Duck.ai) and **Pro $19.99/mo or $199.99/yr** (same privacy stack, higher AI limits). 7-day trial, card required. `HIGH`
**Coverage:** **68 named brokers**, all public, US-only. `HIGH` — narrowest paid coverage in the set.
**Mechanism — the architectural outlier:** *"all the information you provide during setup… is stored locally on your device. Removal requests… are also submitted directly from your device."* No account, random subscription ID, 4-word one-time passphrase. Server touches only broker confirmation emails, deleted in 72h (US policy says 7 days — an internal contradiction). `HIGH`
**Verification:** live record-by-record dashboard, overdue flags at 6 weeks, recheck every few days; **no per-record screenshots**.
**Security:** no SOC 2/ISO, but the **VPN no-log claim is independently audited** (Securitum, Oct 2025–Jan 2026). `HIGH`
**UX:** desktop DuckDuckGo browser required for PIR; single device; cancel and removals decay.
**Best at:** the only competitor whose *architecture* is close to GhostLedger's trust model; no-account anonymity; audited VPN; bundle price; distribution.
**Weakest at:** 68 brokers, US-only, single profile, desktop-only, no proof artefacts.

## 8. Kanary

**Price:** Core $250/yr · Advanced $500/yr · family add-on 50% off · Team (5-seat min, SSO, API). Monthly is advertised but reportedly not obtainable. No free tier. `HIGH`
**Coverage:** no fixed count; "68k sites monitored", counter shows 55,482 unique sites / 4.38M requests. Threat-modelled per person rather than list-driven. `HIGH`
**Mechanism:** human-in-the-loop analysts, CAPTCHA/email/ID handled for you; **screenshots, links and reproducible steps on every result**; a documented whitelist so legitimate media/professional results are not collateral damage. `HIGH`
**Escalation:** 15/30/90-day re-requests, state regulator, **attorney-general escalation**, authorized-agent filings, address-confidentiality enrolment, legal referrals. Deepest escalation machinery in the consumer market.
**Security:** SOC 2 Type 2 claimed but **not published**; TOTP on every account; PBKDF2-SHA256; encrypted at rest; immediate account-data deletion on exit; PostHog analytics; claim "no 3rd parties" contradicts its own AWS/PostHog disclosure. `MED`
**Measured performance:** **23.4% removal (PoPETs 2025, worst of four)**; 34% at four months in Consumer Reports 2024. Vendor claims 90–95% with no published methodology. `HIGH`
**Best at:** threat-modelled prioritisation; escalation machinery; per-result proof; category breadth (Google suppression, social impersonation, LLM removal); executive/enterprise packaging.
**Weakest at:** measured effectiveness at its price; 2026 price increase ($120 → $250–500); "managed" still requires member verification work.

## 9. OneRep

**Price:** $99.95/yr Individual · $191.40 Pro · $179.95 Family (6) · $359.40 Family Pro. 5-day trial with card. `HIGH`
**Coverage:** **318 public people-search sites; 877 total with Pro**, including non-public brokers (Acxiom, Experian, Equifax, TransUnion, LexisNexis, ZoomInfo). `HIGH`
**Mechanism:** fully automated; creates accounts with people-search sites **in your name**; states **"we are not obligated to verify the identity of Users"**. `HIGH`
**Verification:** links and statuses only; **non-public brokers show "Request sent" and can never be verified**. Independent tester could confirm 2 of 21 claimed removals. `HIGH`
**Security:** SOC 2 Type 2 (July 2025), Azure US, 2FA by SMS. **Privacy policy discloses sharing identifiers, online activity and IP geolocation with advertising partners and social networks, which "may be considered 'sale'."** `HIGH`
**The trust finding, verified:**
- 2024-03-14 — Krebs: founder Dimitri Shelest built dozens of people-search sites; Nuwber still active. `HIGH`
- 2024-03-21 — Shelest admits "my only remaining ownership stake in any people search business is Nuwber, Inc." `HIGH`
- 2024-03-22 — Mozilla: interests "do not align with our values", begins wind-down. `HIGH`
- 2025-02-13 — Krebs: Mozilla still promoting OneRep a year later. `HIGH`
- 2025-11-20 — Mozilla ends Monitor Plus; OneRep backend until 2025-12-17. `HIGH`
- 2026-11-12 — OneRep calls the reporting "untrue" and says Nuwber "has since closed". **Its own removal catalogue still lists nuwber.com**, and WHOIS shows the domain updated 2026-11-01. `MED` on closure — the claim is contradicted by the vendor's own data.
**Best at:** price-per-broker; the only large published non-public broker catalogue; cleanest API (REST + webhooks + sandbox, US/CA/UK/AU); zero-effort operation; SOC 2.
**Weakest at:** the founder/data-broker conflict; unverifiable non-public removals; billing notice traps; adtech sharing.

## 10. PrivacyDuck

**Price:** $299/yr flat, whole household. US only. `HIGH`
**Coverage:** "400+" claimed; **the published list says 377**. `HIGH`
**Mechanism:** a named specialist owns each case, software handles repetitive forms; no ID unless a broker demands one. **No published ToS, no Authorized Agent clause, no PoA, no refund policy** (three 404s confirmed). `HIGH`
**Verification:** quarterly plain-English report; no screenshots, no deep links, no live dashboard documented. `LOW`
**Security:** TLS + "encrypted storage", DigitalOcean, no certifications, self-declared missing UK GDPR Article 27 representative. Published retention schedule is unusually specific. `HIGH`
**Credibility problem:** the site contradicts itself — 400+ vs 390 vs 377 sites, one flat price vs 20/25/30% multi-plan discounts, template residue ("RestoreGuard", "EformionGo", "$5M reimbursement", "14-day free trial"), placeholder avatars. `HIGH` on observation.
**Best at:** true household pricing; a named human on every plan; lowest onboarding friction; published retention schedule.
**Weakest at:** no proof of work, no legal instrument, 90-day cadence, no security assurance, self-contradicting storefront.

---

## Cross-cutting findings

1. **Coverage counts are not comparable and mostly not verified.** DeleteMe 969 (list dated), Optery 615+, Privacy Bee 1,386 claimed / 336 active by default, OneRep 877, Aura 525+, Incogni 420+ claimed / 217 counted, PrivacyDuck 377 listed, EasyOptOuts 152 live, DuckDuckGo 68, Kanary none. Any statement of the form "we cover more brokers than X" is comparing a marketing number to a different marketing number.
2. **"Removed" is not a defined term.** Privacy Bee's "Completed" includes unresponsive brokers; OneRep's non-public removals are permanently unverifiable; Incogni shows status but not matched data. Only **Optery** and **Kanary** ship per-record before/after artefacts.
3. **Not one competitor can claim zero-knowledge, and the honest ones say so.** DeleteMe and Incogni admit in their terms that identifiers must go to brokers in the clear. DuckDuckGo is the sole architectural exception: PII stays on the device. GhostLedger is the second, and the only one with no submission at all.
4. **The measurable effectiveness ceiling is ~48%.** The best measured service removes 76.6% of what it finds, but ~59% of what it finds is the wrong person. The category sells a 30%-accurate map and a half-working eraser.
5. **Escalation is the unexploited layer.** Kanary is the only consumer service doing attorney-general escalation and address-confidentiality enrolment. Every other vendor stops at "we asked".
6. **Trust failures are structural, not incidental.** OneRep's founder built the brokers; Aura shares your contact data across its brands; Privacy Bee's coverage number triples between tiers; PrivacyDuck publishes template residue. In a category selling trust, this is the open flank.

*Not verified: subscriber counts for any vendor (none publish audited figures); DeleteMe's removal rate in any controlled study; Optery's and Privacy Bee's efficacy outside affiliate-compensated testing; OneRep's current Nuwber ownership. Absence of a breach disclosure is not evidence of no breach.*
