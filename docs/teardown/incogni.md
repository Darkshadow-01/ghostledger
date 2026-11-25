# Incogni (incogni.com · payments.incogni.com · support.incogni.com)

## Surfaces

| Surface | Status | Evidence |
|---|---|---|
| marketing | analyzed | `screenshots/incogni-marketing.png` |
| pricing | analyzed | `screenshots/incogni-pricing.png` |
| onboarding | analyzed (documented pre-auth) + blocked: payment (actual profile flow) | homepage "Get started in three steps" (screenshot); real profile creation is post-purchase |
| auth | analyzed (login + checkout-as-signup) | `screenshots/incogni-auth-login.png`, `screenshots/incogni-checkout-signup.png` |
| dashboard | blocked: payment required (no account obtainable without purchase) | — |
| profile | blocked: payment required | — |
| settings | blocked: payment required (FAQ quotes auto-renewal toggle "in your account settings") | homepage FAQ text |
| billing | analyzed (pre-auth pricing/checkout) + blocked: payment (authed billing) | `screenshots/incogni-pricing.png`, `incogni-checkout-signup.png` |
| mobile web | analyzed | `screenshots/incogni-mobile-390.png` + `meta name="width=device-width, initial-scale=1"` |

## Sign-up flow

**There is no standalone sign-up page.** Account creation is bundled into paid checkout:

- Path: homepage `Get started` → `/pricing` → `Get Standard` →
  `payments.incogni.com/checkout/v2?slug=removals&frequency=12`
- First field: **"Create your account" → Enter your email address**
  ("We'll use this email to create your Incogni account and contact you.
  You can add more email addresses for data removal later.")
- Then order summary (Standard annual $7.99/mo, $95.88 total, "You're saving 50%") and
  payment methods: **PayPal, Apple Pay, GPay, card ("Complete purchase")**.
- Auto-renewal consent + 14-day withdrawal waiver text shown before purchase.
- Geo alert: **"Incogni isn't available in your location"** + `Change country`.
- Password is never set pre-purchase (set via post-purchase flow).

## Sign-in flow

URL `/auth/login` — h4 **"Login"** — "Enter your sign-up email and password to access your
Incogni account." Email address, Password, `I forgot my password`
(`/auth/password-reset-request`), `Log in` (disabled until fields filled),
`I don't have an account` → `/pricing`. **No SSO. No remember-me. No captcha visible.**

## Recovery

`/auth/password-reset-request` — server-side email reset (page not walked further;
same pattern as DeleteMe: **no recovery key**).

## Onboarding (documented pre-auth)

Homepage "Get started in three steps": 1. Sign up and create your Incogni profile ·
2. Grant us the right to act on your behalf · 3. Sit back and let us do the work for you.
Profile = email addresses to remove + personal details (post-purchase).

## Pricing

Four plans, monthly/annual ("Pay monthly or annually" tab), currency selector:
**Standard $7.99/mo** ($95.88/yr, monthly $15.98) · **Unlimited $14.99/mo** ($179.88/yr) ·
**Family $15.99/mo** ($191.88/yr) · **Family Unlimited $22.99/mo** ($275.88/yr).
30-day money-back guarantee; Black Friday banner (58% off, code BFCM26).

## Mobile web

Responsive single site: viewport `width=device-width, initial-scale=1`; 390px screenshot.

## Sign-up attempt log (10/10 — left)

| # | approach | outcome |
|---|---|---|
| 1 | checkout with email filled | **blocked: payment required + geo-block** (account created only on purchase) |
| 2 | `/auth/register` | 404 |
| 3 | `/auth/signup` | 404 |
| 4 | `/auth/sign-up` | 404 |
| 5 | `/auth/create-account` | 404 |
| 6 | `/free-trial` | 404 |
| 7 | `/trial` | 404 |
| 8 | `payments.incogni.com/signup` | 404 |
| 9 | `app.incogni.com` | DNS does not resolve |
| 10 | `dashboard.incogni.com` | DNS does not resolve |

Support center (`support.incogni.com`) returned **Cloudflare 403** — not bypassed.

## Patterns to borrow / reject

- **borrow:** minimal login form (email + password + forgot link, no SSO clutter);
  disabled-until-valid submit; plain-language copy on what the email is used for;
  plan-first funnel with clear order summary before any commitment.
- **reject:** account creation locked behind payment (GhostLedger sign-up must work with
  zero payment); no standalone sign-up page (our design gives Sign Up a first-class route);
  server-only password reset (no offline path — recovery key gap again); geo-gating copy
  that blocks sign-in entirely.
