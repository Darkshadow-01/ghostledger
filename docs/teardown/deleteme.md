# DeleteMe (deleteme.com · dashboard.deleteme.com)

## Surfaces

| Surface | Status | Evidence |
|---|---|---|
| marketing | analyzed | `screenshots/deleteme-marketing.png` |
| pricing | analyzed | `screenshots/deleteme-pricing.png` |
| onboarding | analyzed (pre-auth) | `screenshots/deleteme-onboarding-quiz.png`, `deleteme-onboarding-quiz-q1.png` |
| auth | analyzed (account created, try 1) | `screenshots/deleteme-auth-login.png`, `deleteme-auth-signup.png`, `deleteme-auth-verification-sent.png`, `deleteme-auth-login-blocked-unverified.png`, `deleteme-auth-forgot-password.png` |
| dashboard | blocked: verification (user click pending) | — |
| profile | blocked: verification (user click pending) | — |
| settings | blocked: verification (user click pending) | — |
| billing | analyzed (pre-auth) + blocked: verification (authed billing) | `screenshots/deleteme-pricing.png` (plans, toggle, checkout links) |
| mobile web | analyzed | `screenshots/deleteme-mobile-390.png` + `meta name="width=device-width"`, `matchMedia('(max-width:768px)')` true at 390px |

## Sign-up flow

URL: `dashboard.deleteme.com/auth/register?redirectURL=/dashboard`

- **h1:** `Join deleteme Today`
- **Fields (all required):** First Name, Last Name, Email, Phone (country combobox + number),
  Password, Repeat Password — both password fields have a **Show** toggle.
- **No SSO.** No Google/Apple buttons anywhere on auth screens.
- **Terms:** one checkbox bundling ToS + Privacy + Refund policy with long legal text;
  `Sign Up` button stays **disabled** until checked.
- **Submit:** created account in one try → redirected to
  `login?registered=true&email=<EMAIL>` (**email leaked into the URL query string**).
- **Post-submit:** alert `Verification sent! Check your inbox to verify your account…`

## Sign-in flow

- **h1:** `Sign in to your Dashboard` — Email, Password (Show toggle), `Forgot password?`,
  `Sign In` button, `Don't have an account yet? Sign up`.
- **No SSO, no remember-me, no captcha** visible pre-auth.
- **Unverified login attempt:** HTTP 400 from `api.deleteme.com/auth/login` → alert
  `Verification sent! We've sent a verification email to <EMAIL>… to activate your account.`
  → **login hard-gated on email verification.**

## Recovery

`/auth/password/forgot` → h1 `Password Reset` — "Enter your email address below, and we'll
send you an email allowing you to reset it." Email + `Send Email` button.
**Pure server-side reset; no recovery key / no offline recovery path.**

## Onboarding (pre-auth)

- Homepage CTAs funnel into an **11-question exposure quiz**
  (`/data-broker-digital-footprint-exposure-quiz`): `Question 1 of 11` progress label,
  one-tap choice buttons, `← Back` / `Next →` (Next disabled until a choice).
- After quiz → sign-up → payment ("Sign Up and Submit Request… Complete your payment").
- FAQ promises post-signup: welcome email + "personal Privacy Dashboard" with three
  Privacy Meters (Data Brokers, Dark Web Exposure, Digital Footprint).

## Pricing

Monthly / Yearly toggle ("Yearly (Save up to 20%)"). Yearly-billed-monthly prices:
For Singles **$10.99**/mo ($131.90/yr), **$19.99**/mo ($239.90/yr), **$24.99**/mo ($299.90/yr).
"Local tax may apply". CTAs go to **guest checkout**
(`dashboard.deleteme.com/checkout/guest?product=N&yearly=true`) — checkout before account.

## Mobile web

Responsive single site (no `m.` subdomain): `viewport width=device-width`; at 390px the
mobile media query matches and layout collapses (screenshot).

## Patterns to borrow / reject

- **borrow:** lightweight login (email + password + Show toggle + forgot link, no SSO clutter);
  disabled-until-terms checkbox; progress-labeled onboarding quiz; guest checkout before account.
- **reject:** phone number required at sign-up (over-collection — GhostLedger sign-up must be
  email + password only); email address echoed into the URL query string (PII in URL —
  GhostLedger rule violation); server-only password reset with no offline recovery (our
  Tuta-style recovery key covers exactly this gap).
