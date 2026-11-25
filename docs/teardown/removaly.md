# Removaly (removaly.com · secure.removaly.com) — DISCONTINUED

**Status: service is dead.** DNS for `removaly.com`, `www.removaly.com` returns
SERVFAIL/REFUSED globally (Cloudflare nameservers refuse all queries — lame
delegation), and `host`/`dig` confirm no records anywhere. Acquired by DuckDuckGo
(2022) and shut down; no live surface exists to sign up on. All evidence below is
from the **Wayback Machine** (captures of 2021-10-26/27), cited per row. Live
sign-up attempts: **0 — impossible** (site does not resolve; nothing to try).

## Surfaces

| Surface | Status | Evidence |
|---|---|---|
| marketing | analyzed (archived, 2021) | `screenshots/removaly-marketing-archived.png` — web/20211027120650 |
| pricing | analyzed (archived, 2021) | `screenshots/removaly-pricing-archived.png` — web/20211027134903 |
| onboarding | n/a — service discontinued (no live account possible) | — |
| auth | analyzed (archived signup + login) | `screenshots/removaly-auth-signup-archived.png` (web/20211027140737), `removaly-auth-login-archived.png` (web/20211026233821) |
| dashboard | n/a — service discontinued | — |
| profile | n/a — service discontinued | — |
| settings | n/a — service discontinued | — |
| billing | analyzed (archived pricing page only) | `screenshots/removaly-pricing-archived.png` |
| mobile web | n/a — service discontinued (cannot serve a dead domain) | — |

## Sign-up flow (archived)

URL `secure.removaly.com/register` — h2 **"Sign up for an account"**
("...or click here to login.")

- **Fields:** Email address, Password, Password Confirmation ("Confirm Password"),
  **Country — fixed, disabled: "United States"** with copy
  **"Country (only serving US users at this time)"**.
- **Button:** `Sign up`. Cross-link: "Log in".
- No SSO, no phone, no captcha visible on the form. Account creation itself could
  not be attempted (site offline).

## Sign-in flow (archived)

URL `secure.removaly.com/login` — h2 **"Sign in to your account"**
("...or click here to sign up.")

- Email address, Password → `Sign in`.
- Links: `Sign up`, **`Forgot your password?`** (server-side email reset; no
  recovery key — same as every other competitor).

## Recovery

Server-side password reset only. **No recovery key.**

## Pricing (archived)

"Removaly Defender Pricing" — three tiers, **billed yearly only** (no monthly
option shown):

| Plan | Price | Yearly total | Scope |
|---|---|---|---|
| PREMIUM | $9.95/mo | $119.40 | one individual |
| PREMIUM COUPLE | $12.95/mo | $155.40 | two individuals |
| PREMIUM FAMILY | $14.95/mo | $179.40 | all household members |

All plans: automated scanning of dozens of sites, Removaly contacts each site and
removes data (people-search site + search engines), "Premium concierge support,
brought to you by the two co-founders." No free tier — homepage pushes free
step-by-step opt-out guides as the funnel ("Free Opt Out Guides" section).
All CTAs → `secure.removaly.com/register`.

## Sign-up attempt log

| # | approach | outcome |
|---|---|---|
| 0 | live `removaly.com` / `www.removaly.com` | **impossible — DNS SERVFAIL/REFUSED globally (service discontinued, DuckDuckGo acquisition); nothing to try, left at 0/10** |
| — | Wayback `secure.removaly.com/register`, `/login` | analyzed as static archives; form submission not possible (archive replay is read-only) |

## Patterns to borrow / reject

- **borrow:** minimal signup (email + password + confirm password; no phone, no
  name, no captcha); cross-links between login/signup ("...or click here to
  login"); plain-language country limitation stated on the field itself;
  founder-concierge support as a plan differentiator; free opt-out guides as the
  no-account funnel entry (GhostLedger's equivalent: the free local scan).
- **reject:** US-only service restriction; yearly-only billing with no monthly
  option; no free tier against competitors (Optery/Kanary/PrivacyDuck all have
  free entry points); no recovery key (industry-wide gap — GhostLedger's
  one-time recovery key is the differentiator); password confirmation field
  (adds friction; our design relies on Show/hide instead).
