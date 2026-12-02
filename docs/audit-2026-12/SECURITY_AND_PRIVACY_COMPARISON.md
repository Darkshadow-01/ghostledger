# Security and Privacy Comparison

**Access date:** 2026-12-02. This document asks a narrower question than the matrix: *if this vendor is breached, subpoenaed, acquired, or simply careless, what happens to me?*

## 1. The only question that separates the field

Every removal service except two must hold your real identifiers in readable form, because it files requests on your behalf. This is not a flaw; it is the operating model. What matters is whether the vendor says so.

| Vendor | Holds plaintext PII? | Admits it publicly? | What a full breach costs you |
|---|---|---|---|
| **GhostLedger** | **No** | Yes — architecture page, threat model | Envelope ciphertext + email. No profile, no brokers, no evidence |
| DeleteMe | Yes (9 fields + PoA) | **Yes**, in ToS | Name, DOB, addresses, relatives, employment, ID; plus a signed authority to act as you |
| Incogni | Yes (name, surname, email, address) | **Yes**, in privacy policy | Identity + the fact you are hiding |
| Optery | Yes (name, birth year, city/state, more) | **Yes** — "if you do not want your data sent to brokers… do not use Optery" | Identity + full exposure map |
| PrivacyDuck | Yes (incl. government ID when required) | Partly | Identity + ID document images |
| EasyOptOuts | Yes (name, DOB, addresses, phones, relatives) | Partly | Identity; **no ID/SSN/PoA retained** |
| DuckDuckGo | **No** — profile stays on device | **Yes** — explicit | Subscription ID + email; no profile |
| Privacy Bee | Yes | Partly | Identity + PoA + payment |
| Aura | Yes + cross-brand marketing share | Contradicts itself | Identity + cross-sell graph |
| Kanary | Yes | Partly | Identity + analyst-visible exposure |
| OneRep | Yes + adtech sharing | Yes, in policy footnotes | Identity + ad-partner profile |

**GhostLedger and DuckDuckGo are the only two whose breach answer is "nothing useful".** That is the entire security differentiation, and it is worth more than every SOC 2 in the table — with one caveat each, below.

## 2. GhostLedger's verified controls

Re-verified from source in this audit; all 433 tests green.

| Control | Implementation | Verdict |
|---|---|---|
| Vault encryption | AES-256-GCM, client-derived master key | **Solid** |
| Password KDF | PBKDF2-SHA256 600k (OWASP floor), per-account salt | **Solid** |
| Recovery KDF | Independent iteration count, separately persisted | **Better than most** — prevents one credential's weakness weakening the other |
| KDF migration | Upgrade-on-sign-in, never silent reinterpretation | **Better than most** |
| Recovery key | 20 chars from a 32-symbol alphabet (~100 bits), offline only, rotatable | **Solid** |
| Server-side verifiers | scrypt for password and recovery | **Solid** |
| TOTP secrets at rest | AES-256-GCM under HKDF(MFA_ENCRYPTION_KEY); production refuses to boot without it | **Good** |
| Sessions | Opaque token, hashed at rest, revocable, listed | **Good** |
| CSRF | Per-session token + pre-auth CSRF for anonymous POSTs | **Good** |
| Headers | CSP `default-src 'self'`, `object-src 'none'`, `base-uri 'self'`, HSTS, nosniff, Referrer-Policy, Permissions-Policy | **Good**, one gap below |
| Rate limiting | Per-bucket (general/auth/MFA/exposure/exposure), proxy-aware | **Good** |
| Evidence integrity | SHA-256 per artefact + hash-chained ledger | **Good**, one gap below |
| Reset flow | No token in JSON; envelope egress gated by recovery-verifier challenge | **Exceptional** — this is a fixed P0, and the fix is better than industry norm |
| Telemetry | None. Verified: no analytics dependency, no outbound calls | **Exceptional** |
| Plaintext PII server-side | None since schema v2 | **Exceptional** |

### Two gaps that matter more than everything else

**G1 — the browser is the trust boundary, and it is under-defended.** The vault key is in page memory after unlock. There is no Subresource Integrity, no Trusted Types, and `frame-ancestors` still permits `https://*.google.com` and `https://*.googleusercontent.com` (`server/security.ts:266`). One script execution, one compromised dependency, one clickjacked frame interaction, and the zero-knowledge property is gone — silently, with no server-side evidence. Every competitor faces this too, but they can at least rotate a server-side credential afterwards. GhostLedger cannot: the data is simply gone.

**G2 — deletion is a database cascade, not cryptographic erasure.** No key-destruction step, no WAL/backup remnant policy. For a product whose promise is "we cannot read your data", the deletion story must be as rigorous as the storage story. It currently is not.

## 3. Competitor security claims, judged

**Privacy Bee — the strongest attested posture in the category.** SOC 2 Type II + ISO 27001, passwordless-only with passkeys/SSO, client-side key derivation, FIPS 140-3 Level 3 HSMs, hash-chained access ledger, published subprocessor list. This is genuinely engineered, not marketing. But: it still holds your PII in plaintext to file requests, and it runs server-side Google/Meta conversion reporting with hashed contact data. `HIGH`

**Optery — the most transparent.** SOC 2 Type II since 2022, AWS KMS with annual rotation, zero-trust access broker, WAF, annual third-party pen test. Publishes its full subprocessor list including OpenAI and Anthropic. Discloses that brokers are independent controllers it cannot control. Holds PII in plaintext intentionally. `HIGH`

**DeleteMe — the enterprise-grade one.** SOC 2 Type 2 since 2021, ISO 27001, TX-RAMP, 24h SOC/MDR. But it also holds a **Limited Power of Attorney** permitting it to sign documents and create accounts in your name. That is the widest blast radius in the category if compromised. `HIGH`

**Incogni — clean and explicit.** SOC 2 Type 2, EU infrastructure, EU–US DPF, explicit retention table (support records 6 years, anonymised analytics indefinitely). No ISO 27001. Electronic-only submission limits exposure but also limits coverage. `HIGH`

**DuckDuckGo — the only true architectural peer.** PII stored locally, requests issued from the device, no account, random subscription ID, 4-word OTP. Server touches only broker confirmation emails (deleted in 72h per help pages, 7 days per the US policy — an inconsistency). VPN no-log claim independently audited. No SOC 2/ISO. `HIGH`

**EasyOptOuts — best data minimisation after the two above.** No ID, no SSN, no PoA, zero analytics, zero ad pixels, no email open tracking, 7-day encrypted backups, 30-day logs, biometric MFA for staff. No certifications, no audit, email-link auth only. `HIGH`

**Kanary — well-intentioned, inconsistently documented.** TOTP on every account, PBKDF2-SHA256, encrypted at rest, immediate deletion on exit. SOC 2 Type 2 claimed but not published; "no third parties" claim contradicts its own AWS/PostHog disclosure. `MED`

**Aura — the clearest contradiction in the set.** ISO 27001 + SOC 2 Type 2 claimed and a "we never sell data" security page, against a privacy policy that shares name, email and contact data with subsidiaries and affiliates including Circle for cross-sell marketing, and states AI features cannot be disabled without losing the service. `HIGH`

**OneRep — the trust failure.** Founder built dozens of people-search sites; admitted a Nuwber stake; Mozilla ended its partnership over it and finally shut Monitor Plus on 2025-12-17. The 2026 denial ("Nuwber has since closed") is contradicted by OneRep's own removal catalogue, which still lists nuwber.com. Policy discloses sharing identifiers, online activity and IP geolocation with ad partners, "may be considered 'sale'". `HIGH` on the reporting, `MED` on current Nuwber status.

**PrivacyDuck — no assurance at all.** TLS and "encrypted storage", DigitalOcean, no certifications, no pen-test disclosure, a self-declared missing UK GDPR Article 27 representative, and no published terms of service. `HIGH` (absence confirmed)

## 4. How GhostLedger actually compares

| Question | GhostLedger | Best competitor | Verdict |
|---|---|---|---|
| Who can read my profile? | Nobody but me | DuckDuckGo (nobody but you) | **Tie, and the strongest position in the market** |
| If breached, what leaks? | Email + ciphertext | DuckDuckGo (email only) | **Second best** |
| If subpoenaed, what is handed over? | Ciphertext | DuckDuckGo (nothing useful) | **Second best** |
| Has an independent auditor checked? | **No** | Privacy Bee / DeleteMe | **Worst in class** |
| Is recovery safe if I lose my key? | Offline key + rotation + challenge-gated reset | Privacy Bee (passkeys) | **Strong** |
| Is my data gone when I delete? | Cascade only | Optery (7-day backup purge) | **Behind** |
| Can a bad dependency steal everything? | Yes, no SRI/Trusted Types | Same for all | **Unaddressed industry-wide** |

**Honest conclusion:** GhostLedger has the best *architecture* and the worst *assurance*. It is the only product in the set that could truthfully publish a warrant canary saying "we have nothing to give you". It is also the only one that has never been examined by anyone.

That combination — exceptional design, zero attestation — is exactly the profile that loses enterprise deals and wins the trust of people who read code. The roadmap should close the assurance gap without touching the architecture.

## 5. What to strengthen, in order

| # | Control | Why | Effort |
|---|---|---|---|
| 1 | SRI + Trusted Types + drop `*.google.com` from `frame-ancestors` | G1 is the only gap that can silently destroy the product's core promise | S |
| 2 | `npm audit` + SBOM + dependency review in CI | Supply chain is the realistic path to G1 | S |
| 3 | Cryptographic erasure + WAL/backup deletion runbook | Makes the deletion promise true | M |
| 4 | Independent penetration test, published summary | Converts architecture into assurance | M (cost) |
| 5 | Passkeys alongside TOTP | Phishing resistance; Privacy Bee already has it | M |
| 6 | Metadata minimisation (hash/truncate IP, drop UA) | Removes the "customer of a privacy product" inference | M |
| 7 | Warrant canary + transparency report | Turns the subpoena advantage into a public claim | S |

**Never do:** server-side plaintext for "smart matching", recovery-key escrow for convenience, analytics or session replay in the SPA, or storing broker credentials to enable automation. Each one converts the only durable advantage into a liability.
