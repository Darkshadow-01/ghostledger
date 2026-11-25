# Kanary (kanary.com · my.kanary.com)

## Surfaces

| Surface | Status | Evidence |
|---|---|---|
| marketing | analyzed | `screenshots/kanary-marketing.png` |
| pricing | analyzed | `screenshots/kanary-pricing.png` |
| onboarding | analyzed (full pre-payment wizard) | `screenshots/kanary-onboarding-name.png` — name → birthday → location → subscribe |
| auth | analyzed (account created, try 1) | `screenshots/kanary-auth-login.png`, `kanary-auth-signup.png` |
| dashboard | analyzed (soft verification gate) | `screenshots/kanary-dashboard.png` |
| profile | analyzed | `screenshots/kanary-profile.png` — "Your information" member table |
| settings | analyzed | `screenshots/kanary-settings.png`, `kanary-auth-settings.png` |
| billing | analyzed | `screenshots/kanary-plan-billing.png`, `kanary-billing-checkout.png` |
| mobile web | analyzed | `screenshots/kanary-mobile-390.png` + `meta name="width=device-width"` |

## Sign-up flow

URL `my.kanary.com/account/register?product_name=COR&frequency=A…`

- Context line above the form: **"Joining Core for $250/year"** (plan carried into signup).
- h1 **"Get set up in 5 minutes or less."**
- **SSO first:** `Sign up with Apple` / `Sign up with Google`, then **or** Email + Password
  (Show password toggle), `Create account` (disabled until valid).
- **No name/phone at sign-up** — only email + password.
- Account created immediately → drops into onboarding wizard (no email verification before
  account exists).

## Onboarding wizard (post-signup, pre-payment)

1. **"What's your name?"** — First / Middle (switch: "I don't have a middle name", required
   unless toggled) / Last. Copy: "You can add maiden names or other name variations later.
   Kanary automatically searches for nicknames."
2. **"What's your birthday?"** — MM-DD-YYYY. "Kanary uses your age to improve accuracy."
3. **"What's your city and state?"** — City + State combobox. "How Kanary detects home
   address or location leaks. You can add additional addresses later."
4. **"Subscribe to Kanary Core"** — Stripe checkout: £198.76/year (currency radiogroup
   GBP/USD), order summary, promo code, "Total due today".

Every step carries the trust footer:
**"🔒 Your data is private, never shared or sold 🔒 Kanary is built to enterprise security standards."**

## Sign-in flow

h1 **"Welcome back to Kanary"** — "Log in with the email you used to sign up."
**Sign in with Apple / Sign in with Google (SSO)**, **or** Email → `Continue`
(email-first step-up), "Forgot password? Click here to reset" → `/accounts/password_reset`.
(Only competitor of the six so far offering SSO.)

## Dashboard

- Verification soft-gate banner: **"One more thing: please verify your email address —
  To prevent abuse, we require a verified email to see results."** + `Resend verification
  email` (dashboard visible, results withheld — soft gate, not a hard login block).
- h1 **"Your latest exposure footprint"**; "View by risk type: Doxxing | Impersonation
  (coming soon)"; cards: Search engines ("Scan in progress, Takes 30min - 3hrs"),
  Data brokers (Spokeo/BeenVerified/Whitepages logos, "~250 brokers checked",
  "0 active exposures / 0 total removed").
- Nav: Home · Settings.

## Profile ("Your information", `/members/summary`)

Table **Name | Status | action**: row = "Darkshadow 01 / <test email> (masked)",
status badge **Unverified**, `Update` button; `Add family member to your account` button.

## Settings

Sidebar: Removal Settings · Help & Support · **Authentication** · **Plan & Billing** · Logout.

- **Removal Settings:** "Designate An Email For Escalating Requests" — select from verified
  emails / add new via Member Information; Save + "Stop Using This Email" (disabled by default).
- **Authentication:** New Password field(s) + Save; `Send password reset email`; primary
  email section ("You use this email to log in…") with chip + Save + `Resend verification email`.
- **Plan & Billing:** Summary (Current plan: **Free**, Primary email, Free badge) → `Upgrade`;
  **Add Payment Method** (Stripe card iframe); **`Delete Account`** button.

## Recovery

`/accounts/password_reset` — server-side email reset. **No recovery key.**

## Pricing

Core **$250** (page also shows "$125/year"), Advanced **$500** ("$250/year"), Team plan;
checkout converts to local currency (£198.76/yr seen). 30-day-ish guarantee not verified.

## Mobile web

Responsive: viewport `width=device-width`; 390px screenshot (plus native iOS/Android apps
linked from footer: Kanary Copilot).

## Sign-up attempt log

| # | approach | outcome |
|---|---|---|
| 1 | `/account/register` email + password | **account created** → onboarding wizard → payment gate (stopped, never paid); dashboard accessible on Free plan |

## Patterns to borrow / reject

- **borrow:** leanest sign-up yet (email + password only, SSO offered alongside — not
  instead); plan context restated at signup ("Joining Core for $250/year");
  progressive onboarding wizard (one question per screen, back button, "add later" copy);
  **trust footer on every onboarding step**; soft verification gate (dashboard visible,
  results withheld) instead of hard lockout; profile as member table with status badge;
  settings split into Authentication / Plan & Billing with Delete Account clearly present.
- **reject:** hard payment gate mid-onboarding before value is shown (GhostLedger shows the
  dashboard first — zero egress, no card); emoji in trust copy (🔒 — our badges use inline
  SVG + label, no emoji in chrome); email verification blocking *results* creates a dead-end
  banner — our design surfaces verification state without hiding the product.
