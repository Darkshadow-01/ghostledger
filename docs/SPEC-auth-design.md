# Spec: Account Auth Reference Design (module: `auth-design`)

## Objective

Turn the approved teardown (`docs/teardown/README.md`) into a FigCraft reference design for
GhostLedger's account-based auth: **Sign Up**, **Sign In**, and **User Profile** screens, plus
revision of the two existing pages that still show the passphrase model.

- **User:** the design-approval gate; through it, the later `apps/web` implementation initiative.
- **Why:** GhostLedger is moving from a passphrase vault to email+password account auth with
  credentials **on-device only, zero server egress** — the existing design file still says
  "Unlock Local Privacy Vault" / passphrase, so pages 04/05 contradict the decided model.
- **Success:** three new screen pages appended to `ghostledger-design.figcraft`, pages 04/05
  revised to the account model, every screen passing the design checklist below — and explicit
  user approval before any `apps/web` code exists.

## Inputs

- `docs/teardown/README.md` — consolidated cross-competitor patterns + never-list (the
  borrow/reject table is the source of truth for what we adopt).
- Interview decisions (recorded below, all resolved — no open product questions).
- `AGENTS.md` — privacy/safety/a11y rules apply to design copy as much as to code.
- Existing design: `/tmp/opencode/ghostledger-design.figcraft` (copy at
  `~/Documents/ghostledger-design.figcraft`) — 6 pages, canonical.

## Resolved decisions (from interview — not open questions)

1. **Account model:** email + password, stored **on-device only, zero server egress**.
   The "account" is local: sign-up creates local credentials; sign-in works **offline**.
2. **No SSO, no email verification** — there is no server to send mail from. Never show
   "check your inbox" copy.
3. **Sign-up = email + password + one-time recovery key** (Tuta-style): after account
   creation the recovery key is shown **once**, with explicit "save it now — never shown
   again" copy and a confirm-the-user-saved-it step.
4. **User Profile = Account section stacked above the existing local data profile**;
   profile PII stays masked behind the Reveal toggle (`aria-pressed`).
5. **Zero payment, zero tiers** — no pricing/checkout anywhere in these screens.

## Screens

### 1. Sign Up (`/signup`)

- **Fields:** Email · Password (Show/hide toggle, helper text with the password rules) ·
  required privacy-consent checkbox. **Nothing else** — no name, phone, country,
  password-confirmation (teardown rejects: DeleteMe phone, Removaly confirm field).
- **No SSO buttons, no captcha widget** — invisible honeypot is an implementation detail;
  the design shows no bot-challenge UI at all.
- **Trust badges on the form** (borrowed from PrivacyDuck): `Local Encrypted Vault ·
  Zero Server Egress · Credentials never leave this device` — inline SVG + text label,
  **no emoji** (rejects Kanary's 🔒 footer).
- **Submit disabled until valid** (all-competitor pattern). Inline `role="alert"` errors.
- **Copy tone:** PrivacyDuck's "just an email and a password to start" minimalism.
- **Then → recovery-key step:** key rendered in a monospace block, `Save` (download/copy)
  + "I've stored it somewhere safe" confirm (disabled until checked) → continues to app.
  Honest microcopy: *this is the only copy you will ever see.*

### 2. Sign In (`/signin`)

- **Fields:** Email · Password (Show/hide) · `Sign in` (disabled until valid).
- **Recovery path:** `Forgot password?` → **Use recovery key** flow (local, works offline)
  — the teardown found *zero* competitors with offline recovery; this screen is where
  that differentiator shows. Server-style "email yourself a reset link" copy is banned.
- **No SSO, no passkey buttons, no remember-me, no captcha** (scope decision; teardown
  shows competitors offering them — rejected deliberately).
- **Offline state:** sign-in must read as fully functional with no network — no
  "connecting…" spinner copy.
- Errors: wrong password → inline alert (no account-exists enumeration — local check
  gives the same message either way).

### 3. User Profile (`/profile`)

- **Stacked sections, Account first:**
  1. **Account** — email (read-only display), Change password (current/new/confirm +
     Show/hide), Recovery key status ("saved at sign-up — cannot be re-shown") + the one
     legitimate action: **generate a new recovery key** (invalidates the old, shown once),
     **Delete local account** (destructive → typed-confirmation dialog, focus-trapped,
     Escape closes, focus restored — vault wipe semantics unchanged).
  2. **Local data profile** — the existing Setup & Vault field set, PII **masked by
     default** with the Reveal toggle (`aria-pressed`, per current e2e contract).
- Copy states plainly: *stored encrypted in your local vault; nothing is uploaded.*

### 4. Revisions to existing pages

- **Page 04 (Setup):** passphrase section → **account creation** section (email +
  password + recovery key step, mirroring screen 1).
- **Page 05 (Unlock modal):** → **Sign In** modal/page (mirroring screen 2). The phrase
  "Unlock Local Privacy Vault" survives as the product headline only where e2e contracts
  require it — design copy must not *add* passphrase wording.

## Design requirements (all screens)

- **WCAG 2.2 AA:** one `h1` per screen, `h1→h2→h3` order, landmark regions, skip link,
  visible focus rings (≥3:1), field labels (placeholder ≠ label), `scope="col"` in any
  table, errors via `role="alert"`, dialogs focus-trapped with Escape + focus restore,
  ≥4.5:1 text contrast, `prefers-reduced-motion` honored (≤150ms or none), no emoji in
  chrome.
- **Privacy in the artifact itself:** no real PII in any design frame — sample values are
  placeholders (`you@example.com`, masked `••••`), filenames/labels never embed identity,
  no console/log notes with PII.
- **Zero bloat:** fonts are the file's existing local/embedded fonts — no Google Fonts
  links, no CDN icons, no analytics, no third-party anything (teardown reject #8).
- **No invented server features:** no "we'll email you", no cloud sync, no social proof
  carousels (teardown borrowed it *lightly* — one restrained trust line max).

## Tech Stack

- **Design:** FigCraft via the figcraft MCP (`file.save` → copy to `~/Documents/`;
  on-disk edits only via `design/sync-tokens.py`-style scripts, never `file.save` from a
  session that predates an on-disk edit — see session lesson).
- **Docs:** Markdown specs only. **No `apps/web` code in this module.**

## Commands

No build/test commands — this module writes a design. Verify with
`inspect_document` / `screenshot` per page; final gate is user review.

## Project Structure

```
docs/SPEC-auth-design.md          → this spec
/tmp/opencode/ghostledger-design.figcraft (+ ~/Documents copy)
  page: Sign Up                   → new
  page: Sign In                   → new
  page: User Profile              → new
  page 04 Setup  …                → revised (passphrase → account)
  page 05 Unlock …                → revised (unlock modal → sign in)
```

## Testing Strategy (design checklist — run before asking for approval)

- [ ] Three new pages exist; pages 04/05 revised; `file.save`d and re-copied to `~/Documents/`
- [ ] Every screen passes the a11y list above (verify via `inspect_document` structure +
      `screenshot` review — heading order, labels, focus indicators visible)
- [ ] Copy audit: grep-equivalent read of every text node — zero "check your inbox",
      zero passphrase/unlock-as-mechanism wording on the three new screens, zero emoji,
      zero real PII, zero third-party references
- [ ] Trust badges + password rules + disabled-until-valid + recovery-key-once flow
      present (teardown borrow list)
- [ ] None of the ten rejected patterns appear (phone, confirm-field, SSO buttons,
      captcha widget, geo text, PII-in-URL patterns, upsell banners, …)
- [ ] `git status` still shows only `docs/**` + `tasks/**`

## Boundaries

- **Always:** design copy obeys AGENTS privacy rules; recovery key shown once and labeled
  as such; a11y checklist per screen.
- **Ask first:** anything touching existing approved pages beyond the two named revisions;
  any new dependency (there should be none).
- **Never:** `apps/web` code; payments/pricing UI; SSO/passkey/captcha UI; "email will be
  sent" copy; emoji; external fonts/icons/CDNs; analytics.

## Success Criteria

- [ ] `docs/SPEC-auth-design.md` approved by user (this document)
- [ ] Plan + tasks approved (spec-driven gate) before any FigCraft build
- [ ] Three new screens + two revisions in `ghostledger-design.figcraft`, checklist green
- [ ] Design approved by user → only then does the separate `apps/web` initiative open

## Open Questions

None — product decisions 1–5 were resolved in the interview (recorded above).
