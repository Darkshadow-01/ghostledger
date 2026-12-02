# Threat Model — GhostLedger (audit edition)

**Date:** 2026-12-02 · **Commit:** `2d2c078` · **Scope:** the whole product as shipped, not the marketed description.

This supersedes the root `THREAT_MODEL.md` for audit purposes. The root document remains accurate about *its* residual gap; this one widens the lens to the operating model, the browser runtime, and the supply chain.

## 1. Assets, in order of what an attacker actually wants

| # | Asset | Where it lives | Loss impact |
|---|---|---|---|
| A1 | Decrypted vault (real name, aliases, addresses, phones, emails, DOB year, broker records, evidence images) | Browser memory while unlocked | Total identity exposure, permanent |
| A2 | Master key + KEKs | Browser memory, derived per unlock | Same as A1, silently |
| A3 | Recovery key | User's paper/USB; never server-side | Account loss if lost; total compromise if stolen with email |
| A4 | Evidence images | Encrypted blobs server-side; plaintext client-side | Leaks correspondence, account numbers, home address |
| A5 | Compliance dossier (PDF/ZIP) | User filesystem | Same as A1, portable |
| A6 | Session token | HttpOnly cookie | Account takeover until revoked |
| A7 | Server DB | SQLite file | Email + metadata + opaque ciphertext |
| A8 | Removal-claim integrity | Vault ledger | Product's core promise becomes unverifiable |

**Design consequence:** A1/A2 dominate everything. Any control that protects the server but not the browser runtime is protecting the least valuable asset.

## 2. Adversaries

| ID | Adversary | Motivation | Capability |
|---|---|---|---|
| T1 | Opportunistic external attacker | Credential stuffing, scraping | High volume, low sophistication |
| T2 | Targeted external attacker | Stalker, abusive ex, doxxer, journalist's adversary | Moderate; may know the victim personally |
| T3 | Malicious insider (operator/contractor) | Curiosity, coercion, sale | Full server access |
| T4 | Compromised third-party broker | Retaliation, breach spillover | Holds the user's submitted data |
| T5 | Account-takeover attacker | Full vault access | Has email or recovery key |
| T6 | Session thief (XSS, malicious extension, shared device) | Live vault access | Runs in the user's browser |
| T7 | Database thief (backup, disk, hosting snapshot) | Bulk PII | Gets ciphertext + metadata |
| T8 | Malicious integration (browser extension, imported ZIP, crafted `.glvault`) | Code execution / data exfil | Controls a file or an extension |
| T9 | Supply-chain attacker (npm dep, CDN, build) | Backdoor | Controls code that runs with vault in memory |
| T10 | Coercive legal demand (subpoena, national security) | Disclosure | Legal, not technical |

## 3. Threat-by-threat assessment

### T1 — Credential stuffing
- **Present:** scrypt password hashing, `authRateLimiter` 12/15 min, per-IP buckets, generic responses, session token hashed at rest.
- **Missing:** breached-password check at signup (HIBP k-anonymity), per-account lockout independent of IP (an attacker rotating IPs is only bounded by the global bucket), device fingerprint anomaly detection.
- **Residual:** MEDIUM. Rate limits are IP-keyed; with `TRUST_PROXY` misconfigured they are attacker-controlled. The env doc warns about this correctly, but nothing enforces it.

### T2 — Targeted attacker who knows the victim
- **Present:** zero-knowledge storage means a compromised server yields nothing; recovery key is a separate factor.
- **Missing:** no duress mode, no "wipe on N failed unlocks", no login-notification with device detail, no way to revoke a session without server access.
- **Residual:** HIGH. This is the adversary the product is *for*, and the browser runtime is where it loses. A stalker with physical device access or a malicious extension wins.

### T3 — Malicious insider
- **Present:** the architecture is the mitigation. An insider gets ciphertext.
- **Missing:** no audit of operator access to `security_events`/session metadata; no separation of duties; no documented break-glass process; hosting provider can snapshot the DB.
- **Residual:** LOW for A1, MEDIUM for metadata (who logs in when, from where).

### T4 — Compromised broker
- **Present:** the user submits their own data; the product does not.
- **Missing:** nothing to add. This is a structural advantage: GhostLedger never hands a third party an authorization to act on the user's behalf, so there is no power-of-attorney document to leak.
- **Residual:** LOW. Worth stating explicitly in marketing, because every competitor carries this exposure.

### T5 — Account takeover
- **Present:** MFA (TOTP), recovery codes, session list + revoke, password change re-wraps the master key, recovery rotation.
- **Missing:** passkeys/WebAuthn (phishing-resistant), step-up auth before `DELETE /api/account`, notification to the account email on new-device sign-in, and — critically — **takeover does not grant plaintext**: the attacker still needs the passphrase. That is the strongest T5 control and it is architectural, not procedural.
- **Residual:** MEDIUM for the account, LOW for the vault contents.

### T6 — Session theft / XSS
- **Present:** strict CSP (`default-src 'self'`, `object-src 'none'`, `base-uri 'self'`), HttpOnly cookies, CSRF tokens, sanitizer (`src/lib/sanitize.ts`), auto-lock.
- **Missing:** no Subresource Integrity, no Trusted Types, no `require-trusted-types-for 'script'`, and `frame-ancestors` still admits `*.google.com` / `*.googleusercontent.com` (`server/security.ts:266`) — a framing surface a production privacy product should not carry.
- **Residual:** HIGH. One script execution = A1 and A2. This is the single largest security gap in the product, and it cannot be closed by server-side work.

### T7 — Database theft
- **Present:** ciphertext only; email + scrypt hashes + pseudonymous metadata.
- **Missing:** no documented encryption-at-rest for the SQLite file itself, so metadata (emails, IPs, timestamps, session history) is plaintext on disk.
- **Residual:** LOW for PII, MEDIUM for the fact that the user is a customer — which, for this product's audience, is itself sensitive.

### T8 — Malicious integration / crafted file
- **Present:** ZIP restore requires password + literal `RESTORE`, validates entry bounds, per-file SHA-256 and the ledger chain (`zip-import.ts`, `src/lib/zip-import.test.ts`). `.glvault` bounds KDF iterations 100k–2M. Imported HIBP JSON is parsed into a fixed finding shape.
- **Missing:** no zip-bomb total-size cap stated in the audit pass (bounds exist; verify they cover decompressed size, not just entry count), no signature on `.glvault` to prove provenance.
- **Residual:** MEDIUM. The restore path is well built but it is the highest-complexity parser in the product.

### T9 — Supply chain
- **Present:** small dependency set (Svelte, Express, Vite, Tailwind, lucide, nodemailer). No runtime CDN. Fonts self-hosted via `@fontsource`.
- **Missing:** no lockfile integrity audit re-run, no SBOM, no provenance/attestation, no dependency-update policy, `npm audit` not part of the gates.
- **Residual:** MEDIUM. A privacy product with an unreviewed transitive dependency is a contradiction.

### T10 — Coercive legal demand
- **Present:** the strongest possible answer — there is nothing to hand over but ciphertext.
- **Missing:** a published transparency/warrant-canary statement, and a documented response policy.
- **Residual:** LOW technically, but the *claim* is unverified without a public statement. This is a marketing asset currently left on the table.

## 4. Attack paths worth naming

1. **XSS → vault exfil → silent, permanent compromise.** No server control stops it. Mitigation: SRI, Trusted Types, narrower `frame-ancestors`, dependency review, and a strict no-`innerHTML` rule enforced by `security:scan`.
2. **Malicious extension reads the unlocked DOM.** The product's own extension proves the pattern is feasible; the defence is auto-lock aggressiveness and an explicit warning, not prevention.
3. **Stolen device + known passphrase.** Auto-lock is the only barrier; there is no device binding.
4. **Metadata correlation.** Email + login times + IPs + recheck flags let a hosting insider infer *that* a person is protecting their identity, and roughly when they act. For a domestic-abuse user, that inference is the harm.
5. **Stale catalog → user submits to a URL that no longer belongs to the broker.** Low severity, high embarrassment: the user may send PII to a domain that has since changed hands.

## 5. Priority order (what to fix first)

| Rank | Control | Threat | Cost |
|---|---|---|---|
| 1 | SRI + Trusted Types + drop `*.google.com` from `frame-ancestors` | T6 | S |
| 2 | `npm audit` + SBOM in CI | T9 | S |
| 3 | Cryptographic erasure + WAL/backup deletion procedure | T7, T3 | M |
| 4 | Passkeys alongside TOTP | T5 | M |
| 5 | Breached-password rejection at signup (k-anonymity) | T1 | S |
| 6 | Metadata minimisation: stop storing full IP/UA, or hash + truncate | T7, T3 | M |
| 7 | Public transparency statement / warrant canary | T10 | S |
| 8 | Catalog freshness pipeline (link-check + re-audit cadence) | operational | M |

## 6. What must never be built

- **Server-side plaintext of any profile field**, for any feature, including "smart matching" or "AI assistance". It converts the only structural advantage into a liability.
- **A custody escrow of recovery keys.** Convenience recovery via the operator destroys the zero-knowledge claim and creates a subpoena target.
- **Any telemetry or analytics SDK in the SPA.** Session replay in this product is a breach, not a bug.
- **Automatic submission on the user's behalf without an explicit, per-request, revocable authorization artefact**, and never with the user's credentials stored server-side.

---

*Confidence: HIGH for everything sourced from code; MEDIUM for operational inference (backups, hosting, insider process) where no repository evidence exists.*
