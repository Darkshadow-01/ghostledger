# Business and Pricing Strategy

**Date:** 2026-12-02. All competitor prices are the annual-billed effective rate in USD, accessed 2026-12-02.

## 1. Market shape as measured

| Vendor | Entry / yr | Family / yr | What the price buys | Gross-margin driver |
|---|---|---|---|---|
| EasyOptOuts | **$19.99** | none | 152 automated opt-outs, 3×/yr | Pure automation, 2 people |
| Incogni | $95.88 | $191.88 (5) | 420+ brokers, automated | Automation + volume |
| OneRep | $99.95 | $179.95 (6) | 318 public / 877 total | Automation + white-label API |
| DuckDuckGo | $99.99 (bundle) | none | 68 brokers + VPN + AI + ID restoration | Bundle + distribution |
| DeleteMe | $129 | $329 (4) | 969 brokers, humans, verification | Human labour + compliance |
| Aura | $144 | $384 (5+kids) | 525 brokers + full security bundle + insurance | Bundle + insurance attach |
| Privacy Bee | ~$192 | none (per-seat) | 1,386 claimed / 336 active | Human escalation tier |
| Kanary | $250 | +50% per member | Threat-modelled, AG escalation | Human analysts |
| Optery | $390 | stacking discount | 615+, screenshots, human QA at $149/mo+ | Human QA on premium tiers |
| PrivacyDuck | $299 | **$299 household** | 377, human specialist | Human labour, tiny scale |

**The market has three price bands:** commodity automation ($20–100), managed service ($130–300), and concierge/executive ($400–2,000+). There is no product priced on *verification*, because none exists to sell.

## 2. Ideal customer profiles

| Segment | Size | Willingness to pay | Why GhostLedger fits | Why it might not |
|---|---|---|---|---|
| **Domestic-abuse survivors / stalking victims** | Large, under-served, often funded by NGOs | High, often third-party funded | Zero-knowledge is the only credible answer; operator cannot be compelled to reveal a safe address | Needs immediate action, not a ledger; the product must *remove*, not track |
| **Journalists, activists, public defenders** | Medium, high-influence | High | Dossier + proof is directly useful in their work; they will read the architecture | Small budgets; they need removal too |
| **Legal aid / victim advocacy orgs** | Small number of buyers, many end users | Institutional budget | A verifiable dossier is a case file; the share link is the product | Procurement cycles; they may need SOC 2 |
| **Privacy-literate consumers** | Medium | Low–medium ($5–10/mo) | They already pay for VPNs; they distrust vendors | DuckDuckGo already owns them at $8.33 bundled |
| **Executives / high-risk individuals** | Small, very high value | Very high ($500–5,000/yr) | The architecture is uniquely suited | Requires humans, response SLAs and a concierge operation |
| **Enterprises (employee protection)** | Medium | High per seat | Privacy Bee/DeleteMe/Aura own this; the "admin cannot read the vault" pitch is strong | SOC 2 required before the first deal |

**Primary ICP for launch:** the privacy-literate individual who is *already* paying someone for removal, plus the advocacy/legal organisation that needs a verifiable case file. The first buys the product; the second validates it.

## 3. Three positioning strategies

### A. Affordable mass-market privacy protection
$19.99–$39/yr, automation-only, high volume, SEO-driven.
- **Pros:** large market; EasyOptOuts proves the economics work at $19.99.
- **Cons:** GhostLedger has no automation and no SEO budget; it would enter as the most expensive-to-build, least-capable option in its own price band. **Reject.**

### B. Premium privacy and identity protection
$100–250/yr, bundle of vault + monitoring + restoration, brand-led.
- **Pros:** matches the market's median price; "private by architecture" is a real premium claim.
- **Cons:** requires an operating removal capability and a bundle (VPN, insurance) that GhostLedger does not have and cannot build cheaply. Aura wins this on distribution. **Reject for now.**

### C. Advanced privacy infrastructure and verification platform
$79–149/yr for individuals; API and licence revenue from legal/advocacy/integration partners.
- **Pros:** leverages the only defensible asset; near-zero marginal cost (client-side compute); no CAPTCHA/ops cost; sells to buyers who value proof over breadth; creates an API business nobody else has.
- **Cons:** unproven demand; small initial market; requires discovery to be useful at all.
- **Recommendation: adopt C, with B as the 18-month destination if discovery and verification land.**

## 4. Recommended pricing

| Tier | Price | Contents | Rationale |
|---|---|---|---|
| **Vault** | **Free** | Encrypted vault, ledger, evidence, dossier export, statutory deadlines | The vault costs almost nothing to serve and is the trust demo. Free is the acquisition channel. |
| **Verified** | **$79/yr** ($8.99/mo) | Discovery (device-side), independent after-state verification, reappearance probes, email alerts | Priced just under Incogni ($95.88) and DuckDuckGo ($99.99) so the comparison is "same money, actually provable". |
| **Advocate** | **$149/yr** | Everything + jurisdiction packs, AG/regulator escalation templates, guided submission library, priority support | Undercuts Optery Extended ($1,490) and Kanary Advanced ($500) by an order of magnitude while offering the escalation they charge for. |
| **Household** | **$199/yr** | Up to 5 separate vaults, separate keys, one bill | Matches PrivacyDuck ($299) and undercuts Aura Family ($384). |
| **API / licence** | Usage-based | Verify a claim, not a person | New category. Price per verification, not per record. |

**Do not charge for**: exporting your own data, deleting your account, or the dossier. Those are the trust proof.

## 5. Unit economics

The structural advantage is cost, and it is large.

| Cost line | GhostLedger (projected) | Typical incumbent |
|---|---|---|
| Per removal request | ~$0 (client device sends/records) | $0.05–0.30 automated; $3–8 human |
| CAPTCHA solving | $0 (none) | Material, per attempt |
| Support per user/yr | Low (self-serve) | $8–25 |
| Storage per user | Ciphertext only; ~tens of KB + evidence blobs | Full PII + correspondence |
| Gross margin | **90%+ projected** | 40–70% |
| Breach liability | Low (no plaintext) | Severe |

**The catch:** the same architecture that zeroes the COGS also removes the labour that customers are paying for. A 90% margin on a product that does not remove anything is a 90% margin on $0.

## 6. Go-to-market

**Do not compete on SEO.** Every incumbent spends heavily there; affiliate comparison sites are the channel, and they are paid. GhostLedger cannot win a content war against DeleteMe.

**Channels that fit the product:**
1. **Open verification.** Publish the precision/recall numbers from real usage, including failures. This is the only marketing asset competitors cannot copy without publishing theirs.
2. **Advocacy partnerships.** Domestic-violence shelters, legal aid, digital-rights NGOs. They have the users, the funding, and an acute need for a tool that cannot be subpoenaed.
3. **Technical credibility.** Security conferences, the threat model, the audit directory, a transparency report. The audience that reads code is small but it is the audience that recommends.
4. **Integration/API.** Sell verification to the tools advocates already use.

**Retention logic:** the vault is sticky (your history lives there), the alerts are the recurring value, and the dossier is the exit value. The product should be easy to leave with your data — that is the pitch, and it is also why people stay.

## 7. Geographic

- **US only at launch.** Every cheap competitor is US-only; international coverage is an operations problem, not a code problem.
- **UK/Canada second** (≈12–18 months), only if paid demand exists. Both have usable statutory frameworks and English-language broker sets.
- **EU last.** GDPR is a selling point but the broker landscape is different and enforcement is member-state-specific.

## 8. The honest numbers

To be a credible business at $79/yr with 90% margin, GhostLedger needs ~12,700 paying users for $1M ARR. Incumbents are believed to be in the hundreds of thousands to millions; none publish audited figures.

**That is achievable, and it is not a category-leadership number.** Category leadership would require removal at scale, which means either building the operation (12+ months, high cost, destroys the privacy model) or partnering for it (faster, keeps the proof layer, splits revenue).

**Recommendation:** aim to be the **verification layer**, not the biggest remover. At 12k–50k users plus API/licence revenue, this is a durable, high-margin, defensible business. Chasing DeleteMe's volume is a funding contest with a worse hand.
