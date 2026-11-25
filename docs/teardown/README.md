# Competitor Teardown — GhostLedger Account Auth

Spec: `docs/SPEC-teardown.md` · Plan: `tasks/plan.md` · Tasks: `tasks/todo.md`

Six competitors × nine surfaces. Cell values: `analyzed` (screenshot path or quoted text
required) · `blocked: <reason>` · `n/a`. Evidence lives in `screenshots/` (untracked, local only).

## Coverage matrix

| Surface \ Site | DeleteMe | Incogni | PrivacyDuck | Kanary | Optery | Removaly |
|---|---|---|---|---|---|---|
| marketing | analyzed | analyzed | analyzed | analyzed | analyzed | analyzed (archived 2021) |
| pricing | analyzed | analyzed | analyzed | analyzed | analyzed | analyzed (archived 2021) |
| onboarding | analyzed (pre-auth) | analyzed (pre-auth); blocked: payment | analyzed (post-signup) | analyzed (pre-payment wizard) | blocked: captcha | n/a — discontinued |
| auth | analyzed | analyzed | analyzed | analyzed | analyzed; signup blocked: captcha | analyzed (archived 2021) |
| dashboard | blocked: verification | blocked: payment | analyzed | analyzed | blocked: captcha | n/a — discontinued |
| profile | blocked: verification | blocked: payment | analyzed | analyzed | blocked: captcha | n/a — discontinued |
| settings | blocked: verification | blocked: payment | blocked: login pending | analyzed | blocked: captcha | n/a — discontinued |
| billing | blocked: verification (pre-auth analyzed) | blocked: payment (pre-auth analyzed) | blocked: login pending (pre-auth analyzed) | analyzed | blocked: captcha (pre-auth analyzed) | analyzed (archived 2021) |
| mobile web | analyzed | analyzed | analyzed | analyzed | analyzed | n/a — discontinued |

**Legend:** 54 cells total — 34 `analyzed`, 15 `blocked` (reason in cell),
5 `n/a` (Removaly discontinued). Per-site evidence paths and quoted text live in
each competitor file.

## Sign-up attempt log

`site | try# | approach | outcome`

| site | try# | approach | outcome |
|---|---|---|---|
| DeleteMe | 1 | direct `/auth/register` on dashboard subdomain | **account created** — gated on email verification (login 400s until verified) |
| Incogni | 1 | checkout with email filled (`/checkout/v2`) | blocked: payment required + geo-block |
| Incogni | 2–8 | `/auth/register`, `/auth/signup`, `/auth/sign-up`, `/auth/create-account`, `/free-trial`, `/trial`, `payments/signup` | all 404 — no standalone sign-up exists |
| Incogni | 9–10 | `app.incogni.com`, `dashboard.incogni.com` | DNS not resolved — **left after 10 tries** |
| PrivacyDuck | 1 | `/new_signup` email + password + policy checkbox | **account created — immediate login, no email verification** |
| Kanary | 1 | `/account/register` email + password | **account created** → onboarding wizard → payment gate (stopped); Free dashboard accessible |
| Optery | 1 | `/signup` email form + Confirm Details dialog | **blocked: captcha** — "Unable to validate captcha" |
| Optery | 2 | one UI-instructed retry | **blocked: captcha (recurred) — left site** (never-list) |
| Removaly | 0 | live `removaly.com` / `www.removaly.com` | **impossible — DNS SERVFAIL/REFUSED globally (service discontinued after DuckDuckGo acquisition); 0/10, nothing to try** |
| Removaly | — | Wayback `secure.removaly.com/register`, `/login` | analyzed as static archives (archive replay is read-only — no submission possible) |

## Cross-competitor auth/profile patterns

Input to `docs/SPEC-auth-design.md`. Consolidated across all six teardowns.

### Sign-up (5 live sites; Removaly archived)

| Pattern | Where seen | GhostLedger decision |
|---|---|---|
| Lean email+password signup, details deferred | PrivacyDuck ("Just an email and a password to start"), Kanary (email+password only) | **adopt** — sign-up = email + password only |
| Name/phone/DOB at or before sign-up | DeleteMe (phone **required**), Optery (name required), Kanary (name in wizard), PrivacyDuck (full address+DOB in profile) | **reject over-collection** — name lives on Setup & Vault, not auth |
| SSO (Apple/Google) offered | Kanary, Optery (+enterprise SSO), DeleteMe none | **reject** — decided scope: email+password only, no SSO |
| Account gated behind payment | Incogni (checkout is the signup) | **reject** — sign-up is free, first-class route |
| Trust badges rendered on the signup form | PrivacyDuck (256-bit TLS, UK GDPR, never sell) | **borrow** — "Local Encrypted Vault · Zero Server Egress" badges on Sign Up |
| Social proof adjacent to auth form | Optery (press carousel, PCMag quotes), Kanary (press quotes on marketing) | **borrow lightly** — one restrained trust line, no carousel |
| Password rules as helper text | Optery (≥8, lower+upper+digit+special), PrivacyDuck (8+ mix hint) | **adopt** — explicit rule text under the field |
| Terms checkbox separated from optional marketing opt-in | PrivacyDuck | **adopt** — required privacy consent ≠ optional marketing |
| Password confirmation field | DeleteMe, Removaly | **reject** — Show/hide toggle instead |
| Honeypot anti-bot field | PrivacyDuck | **adopt** (free, invisible, no captcha) |
| Country/geo restriction | Removaly (US-only), Incogni (geo-block) | **reject** — no geo-gating |
| Email leaked into URL query string | DeleteMe (`?email=` after register) | **reject** — privacy rule: no PII in URLs |

### Sign-in

- **All five live sites:** email + password + forgot-password link; Show/hide toggle
  everywhere except Incogni. Submit disabled until valid (Incogni, Kanary).
- **SSO/passkeys:** Kanary (Apple/Google), Optery (Apple, passkeys, enterprise SSO),
  PrivacyDuck (passwordless email OTP for legacy accounts). GhostLedger: none —
  offline-capable local sign-in is the differentiator.
- **Email-first step-up:** Kanary (email → Continue → password).
- **Hard vs soft verification gate:** DeleteMe **hard** (login 400s until verified);
  Kanary **soft** (dashboard visible, results withheld behind banner); PrivacyDuck
  **none** (immediate login). GhostLedger: **no email verification at all** (decided
  scope — no server to send mail from).

### Recovery (the industry-wide gap)

Every single competitor: **server-side email password reset only.**
DeleteMe `/auth/password/forgot`, Incogni `/auth/password-reset-request`,
PrivacyDuck inline `Reset password`, Kanary `/accounts/password_reset`,
Optery `Forgot password?`, Removaly `Forgot your password?`.
**Zero recovery keys, zero offline recovery anywhere.** GhostLedger's Tuta-style
one-time recovery key (shown once at sign-up) is the unique differentiator —
the spec must make it prominent but honest about "shown once, never again".

### Profile

- **Common fields:** name, email, addresses (PrivacyDuck: full street+DOB+phone;
  Kanary: name+birthday+city/state in wizard; Optery: legal name required for scans).
- **Authorization/e-signature consent:** PrivacyDuck explicit checkbox ("I authorize
  … this is my electronic signature"); Incogni "Grant us the right to act on your
  behalf" (step 2). GhostLedger equivalent: explicit scope statement on Setup & Vault
  (local-only — no third-party submission), no e-sign needed.
- **Family/household members:** Kanary member table (Name/Status badge), PrivacyDuck
  "Manage Family", Removaly Couple/Family plans, Incogni Family plans. GhostLedger:
  out of scope for auth design; local profile stays single-user for now.
- **Profile as progress state:** PrivacyDuck "Complete your profile" h1 + save-and-
  continue; Kanary "Unverified" status badge on member row.

### Onboarding

- Kanary: **progressive wizard, one question per screen, back button, "add later"
  copy, trust footer on every step** — strongest pattern of the six.
- DeleteMe: 11-question exposure quiz with `Question 1 of 11` progress label.
- Incogni: 3-step promise (signup → grant right → sit back).
- All: payment gate appears **before value** in most flows (Kanary, Incogni,
  DeleteMe post-quiz) — GhostLedger shows the dashboard first (zero egress, no card).

### Settings / billing IA

- Kanary's split is the cleanest: **Removal Settings · Help & Support ·
  Authentication · Plan & Billing · Logout**, with **Delete Account** present and
  visible. Authentication page: change password + send reset email + primary email
  chip + resend verification.
- GhostLedger account-auth equivalent: Account section (email+password, recovery key,
  delete local account) stacked above the existing local data profile.

### Patterns explicitly rejected (with reasons)

1. Phone number at sign-up (DeleteMe) — over-collection.
2. PII in URL query strings (DeleteMe) — privacy rule violation.
3. Payment-gated account creation (Incogni) — sign-up must be free.
4. reCAPTCHA / captcha-gated signup (Optery) — never-list + friction; honeypot instead.
5. Emoji in UI chrome (Kanary 🔒 trust footer) — our WCAG/no-emoji rule.
6. Geo-gating (Removaly US-only, Incogni location block).
7. Password confirmation fields (DeleteMe, Removaly).
8. Third-party analytics/consent/chat scripts on auth screens (Optery posthog/osano
   timeouts, PrivacyDuck tawk.to) — zero third-party scripts.
9. Hard email-verification login gate (DeleteMe) — GhostLedger has no verification.
10. Marketing pre-checks / persistent upsell banners on authed screens
    (PrivacyDuck "Upgrade to PRO" everywhere).

## Never-list audit (this run)

| Rule | Result |
|---|---|
| Zero payments / paid trials | ✅ Kanary checkout stopped pre-payment (screenshot only); Incogni checkout never submitted; no card/PayPal interaction anywhere |
| Zero CAPTCHA solve/bypass | ✅ Optery: 2 tries, left on recurring "Unable to validate captcha"; no challenge interaction |
| Zero bot-wall bypass | ✅ Incogni support 403 left as-is; no headers/proxy tricks; Wayback used only for the dead Removaly domain |
| Zero fake personas | ✅ Identity = project test identity from `docs/SPEC-teardown.md` (no phone number, no invented people); placeholder DOB/city only where a wizard demanded a value (Kanary) |
| ≤10 tries per site | ✅ DeleteMe 1, Incogni 10 (left), PrivacyDuck 1, Kanary 1, Optery 2 (left), Removaly 0 (impossible) |
| Screenshots out of repo | ✅ `docs/teardown/.gitignore` ignores `screenshots/` + `credentials.local.txt` |
| Zero PII in committed files | ✅ per-site docs quote labels/copy only; credentials file gitignored |
