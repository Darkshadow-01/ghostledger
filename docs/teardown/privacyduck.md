# PrivacyDuck (privacyduck.com)

## Surfaces

| Surface | Status | Evidence |
|---|---|---|
| marketing | analyzed | `screenshots/privacyduck-marketing.png` |
| pricing | analyzed | `screenshots/privacyduck-pricing.png` |
| onboarding | analyzed (post-signup) | `screenshots/privacyduck-dashboard.png` — post-signup state: "We still need your information" → Add my information; "Your plan isn't active yet" → Choose a plan; free exposure scan widget |
| auth | analyzed (account created, try 1, **no email verification**) | `screenshots/privacyduck-auth-login.png`, `privacyduck-auth-signup.png` |
| dashboard | analyzed | `screenshots/privacyduck-dashboard.png` — h1 "Your removal progress" |
| profile | analyzed | `screenshots/privacyduck-profile.png` — h1 "Complete your profile" |
| settings | blocked: login pending (password reset email requested — credentials lost when /tmp was wiped) | sidebar seen: Personal/Work tabs, Dashboard, Manage Family, Plans, Custom removals (locked), Privacy Concierge (locked), Edit your info, Account, "Upgrade to PRO" upsell (`screenshots/privacyduck-settings.png`) |
| billing | analyzed (pre-auth) + blocked: login pending (authed billing) | `screenshots/privacyduck-pricing.png`; sidebar link `/dashboard/plans` |
| mobile web | analyzed | `screenshots/privacyduck-mobile-390.png` + `meta name="width=device-width, initial-scale=1"` |

## Sign-up flow

URL: `privacyduck.com/new_signup` — h1 **"Create your PrivacyDuck account"**

- **Copy:** "Just an email and a password to start. We'll ask for the details we need to
  remove your data after checkout. If you already paid through Stripe, your plan will be
  linked automatically."
- **Trust badge row on the form:** `256-bit TLS` · `UK GDPR aligned` ·
  `We never sell your data` · `US team since 2011`
- **Fields:** honeypot ("Leave this field empty"), Email*, Password* (Show/hide toggle),
  hint: "At least 8 characters. Mix upper + lower + digits + symbols for a stronger password."
- **Checkboxes:** required "I confirm I have read the Privacy Policy and Cookie Policy.";
  optional marketing opt-in ("I can unsubscribe at any time").
- **Button:** `Create my account` → **immediately logged in, no email verification**, redirect
  to `/pricing` (plan activation).
- **No SSO.**

## Sign-in flow

URL `privacyduck.com/new_signin` — h1 **"Sign in"**

- Copy: "New account? Sign in with your email and password below.
  Returning customer from before 2026? Use the emailed login code — no password needed."
- Email*, Password* (Show/hide + inline `Reset password` button),
  `Login with password`, **Or** → `Email me login code` (passwordless email OTP for legacy
  accounts), "Don't have an account? Sign up".

## Recovery

Inline `Reset password` on the sign-in form (server-side email reset). **No recovery key.**

## Profile ("Complete your profile")

First name*, Last name*, Date of birth*, Country*, Street address, City*,
State/province/region*, ZIP/postal code*, Phone country* + number,
"Alternate spellings, maiden names, or previous addresses, separated by commas.",
field placeholder "e.g. Jonathan David Whitfield", then **electronic-signature checkbox**:
"I am the person named above and I authorize PrivacyDuck to submit privacy requests on my
behalf, as described in the letter. I understand this is my electronic signature."
→ `Save and continue`.

## Dashboard / settings

- Dashboard h1 "Your removal progress" + three prompt cards (add information / activate
  plan / free 12-site exposure scan with First name, Last name, State inputs).
- App shell: left sidebar (Personal/Work tabs; Dashboard, Manage Family → Add a family
  member, Plans `/dashboard/plans`, Custom removals 🔒, Privacy Concierge 🔒, Edit your info,
  Account), top-right "Protect Yourself" + avatar; persistent "Upgrade to PRO" upsell;
  tawk.to chat bubble; cookie dialog (Accept all / Reject non-essential / Customize).

## Pricing

**Standard Protection $299/yr** ("Billed annually · about $24.92/mo · cancel any time").
"Sign Up Free" section + free scan funnel. Founder testimonial with real-world address in
footer.

## Mobile web

Responsive: viewport `width=device-width, initial-scale=1`; 390px screenshot.

## Sign-up attempt log

| # | approach | outcome |
|---|---|---|
| 1 | `/new_signup` email + password + policy checkbox | **account created — logged in immediately, no verification** |

## Patterns to borrow / reject

- **borrow:** email + password only, "details come later" copy (minimal sign-up friction);
  **trust badges rendered on the sign-up form itself** (our equivalent: "Local Encrypted
  Vault • Zero Server Egress"); inline Show/hide + inline Reset password; required privacy
  checkbox separated from optional marketing opt-in; profile screen pairing data fields with
  an explicit authorization/e-signature consent; sidebar IA with locked (paid) items visibly
  locked.
- **reject:** honeypot field is fine but marketing pre-checks/upsell banners on every
  authed screen add noise; profile requires DOB + full street address pre-plan (over-collection
  before purchase — GhostLedger asks only what removal needs, on Setup & Vault); no offline
  recovery path (recovery key gap again).
