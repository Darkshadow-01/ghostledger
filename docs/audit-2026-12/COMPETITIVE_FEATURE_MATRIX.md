# Competitive Feature Matrix

**Access date:** 2026-12-02. Values: **YES** = verified from a primary source · **PARTIAL** = limited or conditional · **NO** = unavailable · **UNKNOWN** = insufficient evidence · **N/A** = not meaningful for this vendor.

Column key: **GL** GhostLedger · **DM** DeleteMe · **IN** Incogni · **OP** Optery · **PD** PrivacyDuck · **EO** EasyOptOuts · **DDG** DuckDuckGo · **PB** Privacy Bee · **AU** Aura · **KA** Kanary · **OR** OneRep.

> Three rules applied throughout: (1) a vendor claiming a capability without a published mechanism is scored PARTIAL, not YES; (2) "submitted" is not "removed"; (3) no competitor gets credit for zero-knowledge — only DuckDuckGo and GhostLedger keep PII off the vendor's servers, and only GhostLedger keeps it out of the browser's network layer entirely.

## A. Discovery and removal

| Category | GL | DM | IN | OP | PD | EO | DDG | PB | AU | KA | OR |
|---|---|---|---|---|---|---|---|---|---|---|---|
| **Data discovery** (finds you without you knowing where) | PARTIAL¹ | YES | YES | YES | YES | YES | YES | YES | YES | YES | YES |
| **Broker coverage** (count, verifiable) | PARTIAL² | YES 969 | PARTIAL 420+/217 | YES 615+ | PARTIAL 377 | PARTIAL 152 | PARTIAL 68 | PARTIAL³ | YES 525+ | PARTIAL⁴ | YES 877 |
| **Removal automation** | NO | YES | YES | YES | PARTIAL | YES | YES | YES | YES | PARTIAL | YES |
| **Manual / human assistance** | N/A⁵ | YES | NO⁶ | PARTIAL⁷ | YES | NO | NO | YES | YES | YES | PARTIAL⁷ |
| **Custom removals** | NO | YES 40–60/yr | YES paid/Unlimited | YES Ultimate | YES | NO | NO | YES | PARTIAL | YES | YES Pro |
| **Verification of removal** | PARTIAL⁸ | YES | PARTIAL | **YES**⁹ | PARTIAL | PARTIAL | PARTIAL | PARTIAL¹⁰ | PARTIAL | **YES**⁹ | PARTIAL¹¹ |
| **Reappearance monitoring** | PARTIAL¹² | YES | YES | YES monthly | YES 90d | PARTIAL 4mo | YES | YES daily | YES daily | YES | YES monthly |
| **Evidence and reporting** | **YES**¹³ | YES | PARTIAL | **YES** | PARTIAL | PARTIAL | PARTIAL | PARTIAL | PARTIAL | YES | PARTIAL |
| **Search-engine removals** | PARTIAL¹⁴ | PARTIAL | NO | PARTIAL | UNKNOWN | NO | NO | YES | PARTIAL | YES | NO |
| **International coverage** | PARTIAL¹⁵ | YES 6 regions | YES 20+ countries | PARTIAL 5 | NO | NO | NO¹⁶ | NO | PARTIAL | PARTIAL US/UK | NO |
| **Family protection** | NO | YES 4 | YES 5 | YES | YES household | NO | NO | NO | YES 5+kids | YES add-on | YES 6 |
| **Executive protection** | NO | YES enterprise | PARTIAL | YES Ultimate | PARTIAL | NO | NO | **YES** | PARTIAL | **YES** | YES |

¹ HIBP breach lookup only (optional key or paste-back). No broker scan.
² 100 catalogued rows, 67 marked verified, **US-only**, static snapshot.
³ 1,386 claimed, **336 monitored by default** until the user expands categories.
⁴ No fixed count; 55,482 unique sites listed.
⁵ No submission capability at all, so "manual assistance" is not a meaningful axis; the product is the record, not the request.
⁶ Electronic-only; skips brokers requiring phone or post.
⁷ Human layer on paid/premium tiers only.
⁸ Verifies *your* artefact against a hash and a timestamp; cannot verify the broker's state.
⁹ Before/after screenshot plus a clickable deep link to the live broker page.
¹⁰ Screenshots exist but are served from an unauthenticated public CDN URL; "Completed" includes unresponsive brokers.
¹¹ Non-public brokers permanently show "Request sent"; 2 of 21 claimed removals could be confirmed by an independent tester.
¹² Scheduler + email digest; nothing re-queries the broker.
¹³ Hash-chained ledger, SHA-256 per artefact, `%PDF-1.4` dossier with embedded images, statutory deadline countdown.
¹⁴ Catalogues search-engine and social guides; no delisting submission.
¹⁵ Jurisdiction-aware deadlines (CCPA 45d, GDPR/PDPA 30d) only; no non-US operations.
¹⁶ PIR is US-only; VPN and AI are global.

## B. Security and trust

| Category | GL | DM | IN | OP | PD | EO | DDG | PB | AU | KA | OR |
|---|---|---|---|---|---|---|---|---|---|---|---|
| **Encryption at rest (client-side)** | **YES** | NO | NO | NO | NO | NO | **YES**¹ | NO | NO | NO | NO |
| **Zero-knowledge capability** | **YES**² | NO | NO | NO | NO | NO | **YES**³ | NO | NO | NO | NO |
| **Authentication security** | YES TOTP + sessions | YES 2FA | PARTIAL 2FA | YES 2FA | PARTIAL | PARTIAL⁴ | YES⁵ | **YES** passwordless+passkey | YES | YES TOTP | PARTIAL SMS |
| **Recovery architecture** | **YES**⁶ | PARTIAL | PARTIAL | PARTIAL | UNKNOWN | PARTIAL | PARTIAL | YES | PARTIAL | PARTIAL | UNKNOWN |
| **Privacy / retention posture** | **YES**⁷ | PARTIAL | PARTIAL | PARTIAL | PARTIAL | **YES**⁸ | **YES**⁹ | PARTIAL¹⁰ | **NO**¹¹ | PARTIAL | **NO**¹² |
| **Independent security attestation** | NO | **YES** SOC2+ISO | YES SOC2 | YES SOC2 | NO | NO | PARTIAL¹³ | **YES** SOC2+ISO | YES SOC2+ISO | PARTIAL¹⁴ | YES SOC2 |
| **Breach history** | none | none public | none public | none public | none public | none public | none public | none public | historical¹⁵ | none public | none public |
| **Third-party / subprocessor disclosure** | N/A¹⁶ | PARTIAL | PARTIAL | **YES** full list | YES | YES | YES | **YES** full list | PARTIAL | PARTIAL | YES |

¹ PII and the removal engine run in the user's browser; DDG servers never hold the profile.
² Server stores only scrypt verifiers and AES-256-GCM envelopes; zero plaintext PII verified in source.
³ Same architecture, shipped at scale, with a no-account random-ID subscription.
⁴ Passwordless email-link login; no second factor beyond email possession.
⁵ No account at all; 4-word one-time passphrase for additional devices.
⁶ Offline recovery key with independent KDF parameters, rotation, recovery codes, and a challenge-gated reset envelope release.
⁷ No telemetry, no analytics, no ad pixels, no PII server-side, opt-in digest containing zero profile data.
⁸ No ID, no SSN, no PoA, no analytics, no ad pixels, no open tracking, 7-day encrypted backups.
⁹ No account, random ID, client-side profile, independently audited no-log VPN.
¹⁰ No sale, but server-side Google/Meta conversion reporting with hashed contact data; retention up to 1 year post-term.
¹¹ Name, email and contact data shared with subsidiaries and affiliates including Circle for cross-sell marketing.
¹² Policy permits sharing identifiers and geolocation with ad partners, "may be considered sale".
¹³ VPN no-log policy audited by Securitum; no SOC 2/ISO.
¹⁴ SOC 2 Type 2 claimed; report only on request, not published.
¹⁵ Aura/Pango corporate history includes the 2019 Have I Been Pwned acquisition era and subsequent brand restructuring; no current Aura system breach found.
¹⁶ GhostLedger has no third-party processors beyond optional SMTP and HIBP.

## C. Commercial and platform

| Category | GL | DM | IN | OP | PD | EO | DDG | PB | AU | KA | OR |
|---|---|---|---|---|---|---|---|---|---|---|---|
| **Pricing and value (effective /yr)** | N/A¹ | $129 | $95.88 | $390 | $299 | **$19.99** | $99.99 | $192 | $144 | $250 | $99.95 |
| **Free tier / free scan** | N/A | YES scan | YES scan | YES scan | YES scan | NO | trial only | NO | trial | NO | YES scan |
| **Refund** | N/A | pre-report only | 30-day | 30-day | UNKNOWN | **150-day** | 14-day EU only | 30d (not Signature) | 60d phone-only | 30-day | first payment |
| **API availability** | NO | NO | NO | **YES** | NO | on request | NO | NO | PARTIAL | YES scan | **YES** |
| **Integrations / partners** | NO | enterprise SSO | Ironwall | SSO/SCIM | NO | business seats | browser bundle | B2B sales | MSP/reseller | SSO/SCIM | **YES** white-label |
| **Customer support** | N/A | email/phone | 24/7 chat + phone | 24/7 email + chat | email/chat/phone | email only | Zendesk | email + concierge | phone-first funnel | email + priority | email/chat/phone |
| **Mobile usability** | responsive web | UNKNOWN | responsive web | **native apps** | responsive web | responsive web | **native + browser** | **native apps** | **native apps** | **native apps** | responsive web |
| **Accessibility (WCAG)** | PARTIAL² | UNKNOWN | UNKNOWN | UNKNOWN | UNKNOWN | UNKNOWN | UNKNOWN | UNKNOWN | UNKNOWN | UNKNOWN | UNKNOWN |
| **Scalability** | LOW³ | HIGH | HIGH | HIGH | LOW | LOW | HIGH | HIGH | **HIGHEST** | MED | HIGH |
| **Regulatory readiness** | PARTIAL⁴ | **YES** | YES | YES | PARTIAL | PARTIAL | PARTIAL | PARTIAL | YES | PARTIAL | PARTIAL |

¹ No billing, plans or entitlement layer exists. This is a greenfield decision, not a regression.
² ARIA roles, focus trap, reduced-motion support present; no axe/WCAG audit performed.
³ Single Node process + one SQLite file + no queue. The client-side design is cheap to scale in bandwidth terms; the server is not built for it.
⁴ Statutory deadline computation and dossier generation exist for CCPA/CPRA, GDPR, PDPA; no registered agent, no DPA, no international operations, no SOC 2.

## Matrix verdict

**GhostLedger wins exactly four rows and ties one:** evidence and reporting, encryption at rest, zero-knowledge, recovery architecture, and privacy posture. Those four rows represent roughly 12% of the surface area the market competes on, but **35% of the audit's scoring weight** — which is why it does not finish last by a wide margin despite having no removal engine.

**It is last or joint-last on eight rows:** discovery depth, broker coverage, removal automation, custom removals, family, executive, international, API/integrations, scalability, regulatory attestation.

**No vendor wins more than five rows.** There is no dominant player; there is a set of specialists, which is why a new entrant with one genuinely defensible axis can survive.
