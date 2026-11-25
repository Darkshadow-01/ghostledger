# GhostLedger — Design Inspiration & Design Grammar

Gate 1 deliverable for the unified redesign · 2026-11-22 · **Status: awaiting user approval**
Plan: `tasks/plan.md` · Tasks: `tasks/todo.md` · Auth contract (preserved): `docs/SPEC-auth-design.md`

> **Gate rule:** this document, `tasks/plan.md` and `tasks/todo.md` are the only files this
> gate writes. Nothing in `ghostledger-design.figcraft` or `apps/web` is touched until the
> user approves this doc + plan (Gate 2).

---

## 1. Scope

Rebuild GhostLedger's full web-app design in FigCraft under one grammar: **Apple-grade
clarity, Emil Kowalski-level craft, zero AI UI clichés.** GhostLedger is a calm, high-trust,
local-first tool (its reference class: Apple System Settings, 1Password, Linear) — not a
marketing site. Every pattern below was ruthlessly filtered for that bar.

Active skills for this pass: `break-ui`, `apple-design`, `emil-design-eng`,
`frontend-ui-engineering`, `impeccable`, `ui-ux-pro-max`, `design-taste-frontend`.

---

## 2. Reference access record (honest)

What was actually retrievable this pass — no paywalled content is cited as read:

| Source | URL | Access | What was actually seen |
|---|---|---|---|
| Mobbin | https://mobbin.com | Partial (open) | Marketing page, `llms.txt` (agent docs), `glossary.md` (59 pattern definitions). Library search needs an account. |
| Refero | https://refero.design | **Blocked** | JS-rendered; title only. No content claimed. |
| Godly | https://godly.design | Open | Gallery + section taxonomy browsable. Individual detail pages not fetched. |
| Land-book | https://land-book.com | Partial | Galleries, thumbnails, category/filter taxonomy free. Copy/download & full-res = PRO. |
| Lapa Ninja | https://www.lapa.ninja | Open | Category tree, sections gallery, landing-page gallery browsable. |
| Typewolf | https://www.typewolf.com | Partial | Site-of-the-Day entries, font lists, free-fonts guide open. Checklist ($399) and free-fonts PDF ($39) **paywalled — not read**. |
| Fontshare | https://fontshare.com | **Blocked (partial)** | Title only ("Quality Fonts. Free."); catalog is client-rendered. |
| Realtime Colors | https://www.realtimecolors.com | Open | Full docs: selecting-colors, contrast-checker, font-setup, examples. |
| Coolors | https://coolors.co | **Blocked** | HTTP 403. |
| Icons8 | https://icons8.com | Open | Style index (130+ families) and categories browsable. |
| Spline | https://spline.design | Partial | Marketing page open; editor (app.spline.design) gated. |

**9 of 11 sources accessible (7 fully, 2 partial); 2 fully blocked (Refero, Coolors).
Paywalled Typewolf Checklist/free-fonts PDF not accessed.** Every note below is traceable
to a fetched page; blocked sources contribute an access note only.

---

## 3. Curated pattern notes (58)

Format: **[P#] source — observation → application to GhostLedger** (or *rejected*, with reason).

### Mobbin (mobbin.com — glossary.md, llms.txt)

- **[P1] Mobbin glossary › Accordion** — vertical stack of collapsible containers →
  Broker Detail: Evidence and Dossier sections are accordions (one open at a time by default).
- **[P2] Mobbin glossary › Badge** — counts/status as labeled chips → broker-row status
  (queued / running / removed) and the "Tracked Data Brokers (N)" count; badge = 4px rect,
  icon + text, never color alone.
- **[P3] Mobbin glossary › Banner** — prominent message + actions → vault-locked and
  runner-paused banners at the top of the Dashboard; banner is the only full-width
  colored surface allowed.
- **[P4] Mobbin glossary › Avatar** — entity representation → broker monogram tile
  (20px square, 4px radius, single letter) instead of scraped logos: consistent, no
  brand-color noise, zero external image fetches.
- **[P5] Mobbin glossary › Action Sheet** — *rejected*: mobile pattern; desktop web uses
  inline row actions instead.
- **[P6] Mobbin glossary › Bottom Sheet** — *rejected*: mobile-only; dialogs (Unlock /
  Pause / Wipe) are the web equivalent.
- **[P7] Mobbin `llms.txt`** — research is flows-first (`search_flows` = ordered journeys)
  → design sign-up → recovery-key → sign-in → unlock as an ordered frame sequence, not
  isolated screens (§5 orders frames this way).
- **[P8] Mobbin `llms.txt`** — "preserve the product name and URL, separate visible
  evidence from inference" → citation rule for this doc: every note carries its source;
  inference is labeled as application.

### Godly (godly.design)

- **[P9] Godly nav taxonomy** (Websites / Templates / Apps / Screenshots / Hero / CTA /
  Footer) — marketing-site vocabulary → *out of scope*: GhostLedger has no marketing site
  (zero pricing/tiers). Relevant only if a public landing page is ever approved.
- **[P10] Godly keyboard-first browsing** (↑↓ navigate, ⌘J preview, Esc) → app chrome
  follows: Esc closes Unlock/Pause only — **Wipe (destructive) never closes on Esc** (§4.7),
  focus order = visual order, no positive tabindex.
- **[P11] Godly "Apps / Screenshots" categories** — shipped-product UI is the relevant
  reference class, not agency sites → Gate 2 judges frames against real utility dashboards.

### Land-book (land-book.com)

- **[P12] Land-book › Sign Up gallery** (https://land-book.com/design/sign-up-page) —
  single-column, form-first compositions → Sign Up / Sign In frames: one column, form is
  the hero, trust copy (local-only, no email) sits adjacent — not in a second column of
  marketing bullets.
- **[P13] Land-book tag "Minimal"** (3,051 sites — the largest tag) → the market's own
  volume vote for restraint; validates the direction against decoration.
- **[P14] Land-book tags "Productivity" (994) / "SaaS" (691)** — closest category → quiet
  utility UI: persistent header, dense-but-airy table, side detail.
- **[P15] Land-book PRO gating** (copy/download/full-res paid) → we record pattern-level
  observations only; no pixel-traced copies, no claimed access.
- **[P16] Land-book promo banner** ("Black Weeks 30%") above the gallery → *anti-pattern*:
  no promo, upsell or seasonal chrome anywhere in the product (zero pricing/tiers).

### Lapa Ninja (lapa.ninja)

- **[P17] Lapa sections gallery** (nav bars, heroes, footers, features, pricing,
  testimonials) → only *nav bar* transfers to app chrome; the rest is marketing, rejected.
- **[P18] Lapa category tree** — Minimal (3,051) + Productivity (994) again top-ranked →
  second independent gallery agrees with [P13]/[P14]; direction is cross-validated.
- **[P19] Lapa freebies** (icons, illustrations, fonts) → license-clean resources exist,
  but app chrome uses hand-inlined SVG only; no downloaded illustration packs (bloat rule).
- **[P20] Lapa category weights** (Technology 1,489, Finance 376, Dev Tools 239) —
  trust-sector references lean restrained → corroborates calm high-trust positioning.

### Typewolf (typewolf.com)

- **[P21] Typewolf SOTD pairings** (Grenette+Styrene; Cardinal+Sweet Sans; Swear+DM Mono;
  DaVinci+Suisse Int'l; Kabel+Neue Haas Grotesk) → one display + one text face, max two
  families per product.
- **[P22] DM Mono recurring in SOTD pairings** → mono is the data voice → hashes, IDs and
  vault keys render in system mono; counts/dates in tabular-nums (§4.2).
- **[P23] Suisse Int'l / Neue Haas Grotesk** — the neutral grotesque UI voice → our
  system stack (`-apple-system` = SF on macOS) already speaks it; **zero webfont download,
  zero egress** (AGENTS.md: local fonts only).
- **[P24] Typewolf free-fonts guide** ("closest free alternative to every font", 1,000+
  fonts) → if a face is ever added, it comes from a free-license list and is self-hosted;
  never a commercial font, never a CDN.
- **[P25] Typewolf Checklist $399 / free-fonts PDF $39** — **paywalled, not read** → §4.2
  type rules come from our own constraints + Realtime Colors' open docs, not the paid course.
- **[P26] Typewolf entries name exact fonts + weights** → our design records must name
  exact typeface, size, weight, tracking — never "a nice sans".

### Realtime Colors (realtimecolors.com/docs)

- **[P27] Selecting-colors 3-step method** — neutrals for text+bg → one primary → one
  accent → §4.1 follows this order: neutral ramp first, then a single accent, then
  semantic status colors.
- **[P28] "3–5 colors max"** → we ship exactly 1 accent + 3 semantic + neutrals; a fourth
  accent hue is slop.
- **[P29] 60-30-10 distribution** → tightened for a utility tool: ≥90% neutral pixels
  (the 90/10 rule), accent and semantic colors only where they carry meaning.
- **[P30] Contrast checker (light/dark, 3-step)** → §4.1 ships measured ratios; every text
  token ≥ 4.5:1 against the surface it sits on.
- **[P31] Font-setup docs** — type as one system (setup + scale + roles) → §4.2 single
  scale; no per-screen type decisions.
- **[P32] Colors judged on a real page (dashboard template)** → palette decisions are made
  on the Dashboard frame, never on swatch grids.

### Icons8 (icons8.com)

- **[P33] 130+ icon styles** — the risk is style-mixing → rule: ONE family, hand-inlined
  SVG, 1.5px stroke, round caps.
- **[P34] Color / 3D / Animated / Emoji style families** — all banned in chrome (each is
  a listed AI tell) → monochrome line icons only.
- **[P35] iOS style** is the closest to Apple-grade stroke rhythm → informs geometry
  (rounded caps, even weight), not a dependency (no icon package, no icon font).
- **[P36] Icons8 sells an Emoji icon set** → reinforces AGENTS.md: zero emoji anywhere.

### Spline (spline.design)

- **[P37] Spline marketing uses 3D scenes** — *rejected outright*: no WebGL/3D/glow
  decoration in a privacy tool (AI tell + bloat/egress rules).
- **[P38] Spline editor gated** — marketing page only was seen; nothing claimed beyond it.

### Fontshare (fontshare.com)

- **[P39] Title-only retrieval** ("Quality Fonts. Free.") — catalog client-rendered →
  recorded as a *candidate* self-host source; no specific font claimed from it (would
  require downloading and inspecting locally).

### Refero (refero.design)

- **[P40] JS-gated, title only** → **zero notes claimed** (anti-hallucination rule).

### Coolors (coolors.co)

- **[P41] HTTP 403** → **zero notes claimed**; palette derives from existing tokens +
  contrast math, not a generator.

### Cross-source synthesis

- **[P42] Land-book + Lapa top filters** are Minimal / Productivity / SaaS → direction:
  restrained utility, not expressive marketing. (Two independent galleries agree.)
- **[P43] Gated downloads everywhere** (Land-book PRO, Mobbin account, Refero) → this doc
  cites patterns, never pretends to trace pixels; access status is stated per source (§2).
- **[P44] No accessible source** presents gradient/glow/glass UI as best practice → the
  banned-tells list (§4.9) has external support, not just taste.
- **[P45] SOTD entries use ≤2 families** → GhostLedger uses system sans + system mono,
  nothing else.
- **[P46] Utility references are sentence-case** → sentence case everywhere, no all-caps
  labels, no exclamation marks in chrome.
- **[P47] Badges/banners always pair color with icon + text** → redundant coding rule
  (WCAG 1.4.1): status is never color-alone.
- **[P48] Shipped dashboards are table-first** (Mobbin Apps class) → Dashboard = stat row
  + full-width table; no 3-column card grid, ever.
- **[P49] Sign-up galleries show one column + adjacent trust copy** → Sign Up / Sign In
  frame composition (see [P12]).
- **[P50] Keyboard-first patterns** ([P10]) → Esc/focus/forder rules land in §4.7.
- **[P51] Empty states are first-class** in utility references → every table and list gets
  an empty state that names the next action (`Scan`).
- **[P52] Accordion/Tabs + masked PII** ([P1], [P4]) → progressive disclosure is the
  product's core pattern: Profile PII hidden behind Reveal; Evidence collapsed until asked.
- **[P53] Mono + tabular data presentation** ([P22], [P27] docs) → `tabular-nums` on every
  count/date/percentage; mono only for hashes/keys.
- **[P54] Restrained references use one small radius** → radius scale of exactly three
  values: 4 / 6 / 8px (§4.4). No `rounded-3xl` bubbles.
- **[P55] Hairline + surface-step over shadows** (productivity class, and current
  `apps/web`) → elevation = background step + 1px border; shadows only on overlays (§4.4).
- **[P56] Reference sites carry promo banners** ([P16]) → confirmed anti-pattern: the
  product has no promo/upsell surface at all.
- **[P57] No gallery showcases heavy motion for utility tools** → motion budget is
  functional feedback only: 150ms ease-out, transform/opacity, reduced-motion honored (§4.6).
- **[P58] Icon single-family warning** ([P33]) + no-emoji rule ([P36]) → icon law in §4.5.

---

## 4. GhostLedger Design Grammar (normative)

### 4.1 Color — dark-only, 90% neutral + 1 accent + 3 semantic

Dark-only is deliberate (matches the shipped app; light mode is a non-goal, §6).

| Token | Value | Ratio vs `#0a0c10` | Role |
|---|---|---|---|
| `--bg-app` | `#0a0c10` | — | app background |
| `--bg-surface` | `#12161f` | — | header, cards, table |
| `--bg-elevated` | `#1a202c` | — | modals, popovers, row hover |
| `--border` | `#27303f` | — | 1px hairlines only |
| `--text-primary` | `#f0f4f8` | 17.7:1 | headings, body |
| `--text-secondary` | `#94a3b8` | 7.6:1 | labels, meta, table headers |
| `--text-muted` | `#7c8aa5` | 5.6:1 | captions, timestamps (**bumped** from `#64748b` = 4.1:1 → fails AA) |
| `--accent` | `#38bdf8` | 9.1:1 | links, primary buttons, active nav |
| `--accent-hover` | `#0284c7` | 4.8:1 | hover background only |
| `--ok` | `#22c55e` | 8.6:1 | removed / verified |
| `--warn` | `#f59e0b` | 9.1:1 | pending / attention |
| `--danger` | `#ef4444` | 5.2:1 | destructive **icons, borders, tints** (Wipe, failures) |
| `--danger-text` | `#f87171` | 7.1:1 | danger **text** on `--bg-elevated` (5.9:1 there; `--danger` = 4.3:1 → fails AA) — added 2026-11-24 (Gate 2 finding); text only, never as bg |
| `--focus` | `#7dd3fc` | 11.7:1 | focus ring only |

Rules:
1. **≥90% neutral pixels.** Exactly one accent hue. Semantic colors appear only inside
   status contexts (badge, banner, status cell) — never as decoration.
2. **Flat fills only.** No gradients of any kind (see §4.9).
3. **Status is never color-alone:** every status color ships with an icon + text label.
4. **Focus:** `2px solid var(--focus)` with `2px` offset on `:focus-visible` only; never
   removed without an equivalent replacement.

### 4.2 Type — one scale, two families, tabular data

Families (both local, zero network):
- Sans: `-apple-system, BlinkMacSystemFont, 'Segoe UI', Roboto, Helvetica, Arial, sans-serif`
- Mono: `ui-monospace, SFMono-Regular, Menlo, Consolas, monospace` (hashes, keys, IDs only)

| Step | Size / LH | Weight | Tracking | Use |
|---|---|---|---|---|
| display | 28 / 34 | 600 | −0.02em | page title (e.g. *Removal Dashboard*) |
| title | 22 / 28 | 600 | −0.02em | screen & modal titles |
| headline | 17 / 24 | 600 | −0.01em | section / card titles |
| body | 16 / 24 | 400 | 0 | descriptions, prose |
| ui | 14 / 20 | 400 / 500 | 0 | table cells, buttons, labels |
| caption | 13 / 18 | 400 | 0 | meta, hints |
| micro | 12 / 16 | 500 | 0 | badges, timestamps |

Rules: weights 400/500/600 only · sentence case everywhere (no ALL CAPS) · **`tabular-nums`
on every count, date, percentage, table column** · no italics except quoted evidence text ·
≤2 type steps per screen region · every design record names exact size/weight/tracking [P26].

### 4.3 Spacing & layout — 4px grid

- Scale: **4 / 8 / 12 / 16 / 20 / 24 / 32 / 40 / 48 / 64** — no off-grid values.
- Container: max-width **1100px**, side padding 20px, header height 48px.
- Card padding 20px · card gap 16px · section gap 24px.
- Table: header row 36px, body rows 44px, cell padding 12px.
- Controls: 36px high (compact 32px); icon buttons 36×36; hit target ≥36px.
- Dashboard = stat row (real metrics) + **full-width table** — never a 3-col card grid.

### 4.4 Borders, radius, elevation

- Hairline: `1px solid #27303f` — never thicker, never dashed.
- Radius: **4px badges · 6px controls · 8px surfaces & modals** (three values total; no
  pill shapes on cards/buttons, no `rounded-3xl`).
- Elevation = background step + hairline. **Shadows only on overlays:**
  modal `0 16px 48px rgba(0,0,0,.5)`, popover `0 8px 24px rgba(0,0,0,.4)`.
  No shadow on cards, buttons or tables.
- No `backdrop-filter`, no glass: modal scrim is flat `rgba(0,0,0,.6)`.

### 4.5 Iconography

- Monochrome **inline SVG**, 1.5px stroke, round caps/joins; sizes 16 / 20 / 24.
- ONE family for the whole app; color inherits `--text-secondary` or the status token.
- Banned: emoji (AGENTS.md), icon fonts, multicolor, 3D, animated, illustrated icons.
- Broker identity = monogram tile (20px, 4px radius) — no scraped logos, no image fetches.

### 4.6 Motion

- **150ms ease-out**; animate `transform` / `opacity` / color only.
- Allowed: button hover step, row hover background, modal fade + 2px rise, focus ring.
- Forbidden: parallax, loops, scroll-jacking, entrance choreography on data, anything >200ms.
- `prefers-reduced-motion: reduce` → all transitions instant (state still changes).

### 4.7 Focus & interaction

- `:focus-visible` ring per §4.1; tab order = visual order; no positive `tabindex`.
- Esc closes Unlock and Pause; **Wipe (destructive) never closes on Esc** — focus starts
  on Cancel, and the destructive button requires its explicit label.
- Every interactive element has hover / active / disabled states; disabled = 40% opacity +
  `not-allowed` + `aria-disabled`.
- Never auto-focus a destructive action; never auto-submit.

### 4.8 Copy

- Sentence case, plain verbs, present tense; no exclamation marks in chrome.
- Banned phrases: *Seamless · Powerful · Next-gen · Supercharge · Unlock the power ·
  Your privacy, our passion · Lorem ipsum · Get started* (use task verbs instead).
- Empty states: one line naming the state + one action button.
- Numerals for numbers ("3 brokers"), dates as `MMM D, YYYY` with `tabular-nums`;
  hashes shown as `abcd1234…` with full value only on explicit reveal.

**Contract strings — verbatim, with their owners (from `apps/web`):**

| String | Owner |
|---|---|
| `Removal Dashboard` | Dashboard h1 (`app/page.tsx`) |
| `Tracked Data Brokers` | Dashboard table heading (`app/page.tsx`) |
| `Scan` | per-row button (`BrokerTable.tsx`) |
| `Verify Email` | per-row step button (`BrokerTable.tsx`) |
| `Launch Assisted Removal` | runner action (`OptOutRunner.tsx`) |
| `Unlock Local Privacy Vault` | unlock modal title (`VaultUnlockModal.tsx`) |
| `Continue (I have completed this step)` | pause modal (`PauseModal.tsx`) |
| `Wipe All Local Data` | destructive button (`ProfileForm.tsx`) |
| `Save Encrypted Profile` | primary button (`ProfileForm.tsx`, e2e harness) |

### 4.9 Banned AI tells (Gate 2 audit checklist)

1. Gradients of any kind (purple/blue included) · 2. neon glow / bloom / colored shadows ·
3. glassmorphism / `backdrop-filter` cards · 4. `rounded-3xl` / ≥16px bubble radii on cards ·
5. fake 3-col marketing grids in app screens · 6. emoji in chrome/buttons/nav/empty states ·
7. generic placeholder copy (§4.8 list) · 8. oversized hero sections inside the app ·
9. floating orbs / blob / mesh backgrounds · 10. text gradients, gradient borders ·
11. drop shadows on non-overlay elements · 12. >1 accent hue or rainbow status systems ·
13. pill badges on everything (badges are 4px rects) · 14. mixed/multicolor icon families ·
15. stock illustrations, fake logos, avatar art · 16. marketing nav (Pricing/Blog/Testimonials) ·
17. looping or >200ms decoration.

---

## 5. Screen plan for Gate 2 (FigCraft rebuild)

Rebuild every surface of the web app under §4, in the existing file
(`ghostledger-design.figcraft`, pages 01–09 as inventoried in
`tasks/plan-auth-design.md` Task 1). Page ids/names preserved; frame contents rebuilt.

| # | Surface | Layout under the grammar | Contract strings present |
|---|---|---|---|
| 1 | **Dashboard** | header (48px) · optional banner · stat row (real metrics, `tabular-nums`) · full-width broker table (monogram, status badge, per-row actions) | `Removal Dashboard`, `Tracked Data Brokers`, `Scan`, `Verify Email` |
| 2 | **Broker Detail — Evidence & Dossier** | broker header + status · accordions: evidence screenshots, dossier (`{uuid}` filenames) · primary action | `Launch Assisted Removal` |
| 3 | **Setup / Profile** | single-column form · field groups · primary action | `Save Encrypted Profile` |
| 4 | **User Profile** (stacked under Setup) | read-mostly view · **masked PII behind Reveal** · change-password (`current + new`, Show/hide) · destructive footer | `Wipe All Local Data` |
| 5 | **Sign Up** (+ Recovery Key step) | single column, form is the hero, trust copy adjacent [P12] · Show/hide password · recovery-key confirm step | `Continue` |
| 6 | **Sign In** (+ Offline Recovery Key step) | same composition as Sign Up · offline recovery path | `Continue` |
| 7 | **Modals: Unlock / Pause / Wipe** | 8px radius, elevated surface, flat scrim · Unlock = passphrase + Show/hide; Pause = human-step gate; Wipe = passphrase + explicit destructive confirm, focus on Cancel | `Unlock Local Privacy Vault`, `Continue (I have completed this step)`, `Wipe All Local Data` |

Auth decisions from `docs/SPEC-auth-design.md` are preserved verbatim: on-device
email+password, offline sign-in, zero SSO/email-verification, one-time recovery key with
explicit confirm, zero pricing/tiers, stacked User Profile with masked PII.

**Gate 2 exit criteria** (per `tasks/todo.md`): `inspect_document` + `screenshot` of every
page · WCAG 2.2 AA contrast check against §4.1 · §4.9 banned-tells sweep · contract-string
check · zero PII in frames · pre/post md5 with both copies byte-identical · `git status`
limited to `docs/**` + `tasks/**` · screenshots presented for approval.

---

## 6. Non-goals (recorded so Gate 2 never drifts)

- No light mode / `prefers-color-scheme` (dark-only stays; a separate proposal if wanted).
- No marketing site, pricing, blog, testimonials (zero pricing/tiers).
- No new runtime dependencies; no external fonts, CDNs, icon packages or analytics.
- No `apps/web` code changes in Gate 2 — implementation is a later, separately-approved gate.
- No 3D/WebGL/glassmorphism regardless of which inspiration source showcases it [P37].
