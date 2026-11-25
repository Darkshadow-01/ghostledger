# Optery (optery.com · app.optery.com)

## Surfaces

| Surface | Status | Evidence |
|---|---|---|
| marketing | analyzed | `screenshots/optery-marketing.png` (page loads slowly — third-party stats.wp.com / osano / posthog time out) |
| pricing | analyzed | `screenshots/optery-pricing.png` |
| onboarding | blocked: captcha (no account obtainable) | — |
| auth | analyzed (signup + login documented; signup blocked) | `screenshots/optery-auth-signup.png`, `optery-auth-login.png` |
| dashboard | blocked: captcha (no account) | — |
| profile | blocked: captcha (no account) | — |
| settings | blocked: captcha (no account) | — |
| billing | analyzed (pre-auth pricing) + blocked: captcha (authed billing) | `screenshots/optery-pricing.png`; `app.optery.com/plans` redirects to login |
| mobile web | analyzed | `screenshots/optery-mobile-390.png` + `meta name="width=device-width, initial-scale=1"` |

## Sign-up flow

URL `app.optery.com/signup` — h1 **"Sign Up"**, h4 **"Create free account to get started"**

- **Auth method chooser:** `Sign Up with Email` · `Sign Up with Apple` ·
  `Sign Up with Single Sign-On` (enterprise SSO).
- Email form: **First Name (required), Last Name (required)**, Country combobox (default
  United States), Email, Password (Show password; rules: **≥8 chars, lower + upper + digit +
  special**), terms checkbox ("I agree to the terms of service and privacy policy" with
  inline ToS/Privacy buttons), `Continue`.
- **reCAPTCHA notice under the form:** "This site is protected by reCAPTCHA…"
- After filling: **"Confirm Details" dialog** — "Optery requires your full legal name, to
  scan and remove your personal information effectively. Having only initials in the name
  fields would affect the quality of scans." (First/Last re-asked + `Confirm`).
- Name validation hint: "Names can only contain letters, spaces, apostrophes ('), and
  hyphens (-)."
- **Submit result:** `Unable to validate captcha, please try again.` — repeated on one
  UI-instructed retry → **left (never bypassed)**. No account created.
- Left panel: press/testimonial carousel (PCMag Editors Choice, Digital Trends, Consumer
  Reports) + "Backed By / Accredited by" badges — **social proof on the sign-up screen**.

## Sign-in flow

h1 **"Login"** — left panel: "Remove your personal info from **623+ data brokers**".
Email, Password (Show password), `Forgot password?`, `Login` button, plus:
`Sign In with Apple`, **`Login with passkey`**, `Sign in with Single Sign-On`, `Sign Up` link.
(Most auth methods of the six: password + Apple + **passkeys** + SSO.)

## Recovery

`Forgot password?` link (server-side email reset; page not submitted — same class as others).
**No recovery key.**

## Pricing

**Free BASIC** ("self-service opt out", "No credit card required", "Sign up for Free Ongoing
Monitoring") · **$3.99/month** (removal from 375+ Sites, 30-Day Money Back Guarantee) ·
**$14.99/month** · **Ultimate $24.99/month** ("Humans + Machines" approach). Free tier is a
headline differentiator (also cited in PCMag quote on signup screen).

## Mobile web

Responsive: viewport `width=device-width, initial-scale=1`; 390px screenshot; native
iOS/Android apps linked.

## Sign-up attempt log

| # | approach | outcome |
|---|---|---|
| 1 | email form fully valid (incl. Confirm Details dialog) | **blocked: captcha** — "Unable to validate captcha, please try again." |
| 2 | one UI-instructed retry of Continue | **blocked: captcha (recurred) — left the site** (spec never-list: never solve/bypass) |

## Patterns to borrow / reject

- **borrow:** auth-method chooser with clear hierarchy (email first, SSO/passkey as
  alternatives — our design stays email+password only but the chooser pattern is clean);
  explicit password rules shown as helper text; "Confirm Details" second-look dialog for
  name quality (we ask name on Setup & Vault, not at sign-up); social proof adjacent to the
  form; free tier stated with "No credit card required".
- **reject:** reCAPTCHA gating account creation entirely (GhostLedger: no captcha, local
  account — this is exactly the friction account-based competitors add); Country defaulting
  to United States for everyone (wrong-by-default); multi-hundred-ms third-party scripts
  (analytics/consent) that stall page load — we ship zero third-party scripts.
