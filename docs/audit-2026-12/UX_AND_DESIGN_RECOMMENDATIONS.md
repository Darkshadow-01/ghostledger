# UX and Design Recommendations

**Date:** 2026-12-02. Based on the live application (captured at 1440×1000 on 2026-12-02), the 17-component source tree, and the interaction patterns documented by nine competitors.

## 1. What the product currently communicates

The sign-in screen is the whole problem in one image.

- Headline: *"Your data removal ledger, encrypted end-to-end."*
- Sub-headline: *"Anonymous sessions use hardened HttpOnly cookies, CSRF checks, scrypt password hashing, and parameterized SQL persistence while broker dossiers remain AES-256-GCM encrypted."*
- Trust panel: *"Password auth · scrypt + HttpOnly cookie" / "Vault encryption · AES-256-GCM" / "Reset link expiry · 15 min · Single-use" / "Tracked brokers · 100 brokers · SHA-256 chain"*

Two of those four rows describe **the server's implementation**, which the user cannot evaluate and did not ask about. The fourth says "100 brokers", which every competitor would read as *100 brokers removed*, and which the product does not do.

**Verdict:** the screen is honest and technically distinguished, and it sells the wrong thing to the wrong person in the wrong order. A security engineer will be impressed. A person whose address is on 40 people-search sites will not see themselves.

## 2. The information architecture problem

Current views: `dashboard · exposure · detail · ledger · profile`.

That is a **data model**, not a user journey. It maps to the vault's tables (records, exposure, evidence, audit, settings), not to the questions a user actually asks:

1. *Am I exposed, and where?* → currently `exposure`, but it requires the user to bring their own findings.
2. *What is happening right now?* → split across `dashboard` and `detail`.
3. *Can I prove I fixed it?* → `ledger`, which is the differentiator and is buried.
4. *What should I do next?* → nowhere.

**Recommended IA — four destinations, one action each:**

| Destination | Question it answers | Replaces |
|---|---|---|
| **Exposure** | Where am I, and how bad is it? | dashboard + exposure + broker list |
| **Cases** | What is in flight, and what do I do next? | detail + status lists |
| **Proof** | What can I show someone? | ledger + dossier |
| **Vault** | What does the system know, and who can read it? | profile + security settings |

The broker catalogue becomes a filter inside Exposure, not a destination. The command palette should stay (it is cheap) but must not be the primary navigation for a five-screen app — it is a power-user affordance solving a problem this product does not have.

## 3. The central design idea: claim → evidence → verification

No competitor visually distinguishes **what the user says** from **what was verified**. GhostLedger can, and it should be the entire visual language.

Every removal state gets three separable marks, never collapsed into one green tick:

```
┌─────────────────────────────────────────────┐
│  Whitepages                          ● Live │
│  ─────────────────────────────────────────  │
│  Claimed removed      12 Nov 2026  ✓ attested│
│  Evidenced            screenshot · SHA-256  │
│  Verified absent      19 Nov 2026  ✓ probe  │
│  Next probe           19 Feb 2027           │
└─────────────────────────────────────────────┘
```

This single pattern is worth more than any dashboard redesign. It is:
- **Honest** — it shows exactly what is known and by whom.
- **Legible to a lawyer** — three facts with dates and a hash.
- **Uncopyable in a screenshot** — competitors have one status field; they cannot render this distinction because they do not make it.

## 4. Screen-by-screen

**Sign-in / sign-up.** Lead with the user's situation: *"Your name, address and phone are on people-search sites. See which ones, remove them, and keep proof."* Move the cryptography to a "How this works" panel one click away — it is a *reason to believe*, not the pitch. Kill "parameterized SQL persistence" entirely; it is a claim about code hygiene that means nothing to a buyer and invites scrutiny of a claim that is not the product's differentiator.

**Onboarding.** Today it is a form. It should be a **first result**. One field (name + city/state), then a progress state that resolves into a list of real exposures. If discovery cannot run yet, say so and offer the HIBP check — but never present an empty dashboard as success. Kanary's 5-minute onboarding and EasyOptOuts' plain-language field explanations are the benchmarks; Privacy Bee's 42 confirmations is the anti-pattern.

**Exposure.** Replace the current risk-score card with a ranked list of *specific findings*, each with: the broker, the data exposed (name / address / phone / relatives), a screenshot thumbnail, a risk tier, and one primary action. A single score ("Exposure 68/100") is comfortable to design and useless to act on. Group by *what is exposed*, not by broker category — users care that their address is public, not that a site is "people_search".

**Cases.** A timeline per broker, not a status badge. Each case shows the request date, the statutory deadline, the last broker reply, and the next scheduled probe. Surface the deadline as the primary urgency signal; Optery's regressing percentages are the cautionary tale here — progress that goes down destroys trust unless it is explained in place.

**Proof.** This should be the most polished screen in the product, because it is the only one nobody else has. It should read like a case file: chronological, hash-stamped, exportable, with a clear "share read-only" affordance. Today it is a ledger table; it should be a *document*.

**Vault / security.** This is where the AES-256, scrypt and threat-model content belongs, in plain language with the technical detail expandable. Show the encryption status, the session list, the recovery key state, and a one-click "delete everything, cryptographically" — with a receipt.

**Subscription.** None exists. When it does: one plan shown, no dark patterns, cancel in-product, and the refund policy stated on the same screen as the price. The category's worst friction (Aura's phone-only refunds, OneRep's notice-period traps, DeleteMe's pre-report-only refund) is a differentiator waiting to be taken.

## 5. Visual system

The current dark palette (near-black `#111318`, blue accent, Geist Mono for numbers, Inter for text) is genuinely good and should be kept. It reads calm and technical without being cold. The changes are about hierarchy, not a rebrand.

- **Type:** Inter for prose; Geist Mono reserved for *evidence* — hashes, dates, record IDs, prices. Right now mono is used decoratively; make it mean "this is a verifiable fact."
- **Colour:** one accent (blue) for actions. Status must not rely on colour alone: use icon + label + colour (`✓ attested`, `✓ probe`, `! overdue`). Three greens are worse than one green and a word.
- **Density:** the dashboard currently packs telemetry, a score, tabs, a list and a launcher into one viewport. One primary object per screen. Empty space is a feature in a trust product.
- **Motion:** 120–180ms, ease-out, no bounce, respect `prefers-reduced-motion` (already handled). Nothing should animate that the user did not cause.
- **Trust marks:** a persistent, quiet footer line — "Server cannot decrypt this vault" — is worth more than a banner.

## 6. Mobile

`MobileBottomBar.svelte` exists and the layout is responsive. The failure mode is the vault: 600k-iteration PBKDF2 on a mid-range phone is a multi-second unlock, and auto-lock makes it recur. Benchmarks: DuckDuckGo's PIR is desktop-only precisely because of this; Aura and Optery ship native apps.

**Recommendations:**
- Measure unlock time on a real low-end Android before shipping mobile as a claim.
- Show a determinate progress state during derivation (it is CPU-bound and predictable).
- Offer a longer auto-lock window on mobile, with a prominent manual lock.
- Never require the recovery key flow on mobile without a "do this on a computer" warning — losing a key on a phone is how accounts die.

## 7. Accessibility

ARIA roles, a focus trap, `sr-only` labels and reduced-motion support are present — better than most of this category, none of which publishes a conformance statement. But no axe run, no keyboard-only path test, and no screen-reader test has been done.

**Do:** axe on every view in CI; a keyboard-only script through signup → add record → evidence → export; visible focus rings on the dark theme (contrast is the likely failure); 44px minimum targets (partly present); announce state changes with the existing `aria-live` region.

**Publish** a short accessibility statement. In this category, nobody has one, and the audience includes people for whom accessibility is not optional.

## 8. The three changes with the highest return

1. **Three-state evidence marks** (attested / evidenced / probe-verified) on every case. One component, and it makes the product's entire thesis visible.
2. **Rewrite the first screen around the user's exposure**, not the server's cryptography. Same information, one click deeper, different buyer.
3. **Turn Proof into a document**, not a table. It is the only screen a competitor cannot screenshot and imitate.

## 9. What not to copy

- Privacy Bee's 42-step confirmation flow.
- Optery's regressing progress percentage without context.
- Aura's phone-first sales funnel.
- Any "Exposure Score" that cannot be explained in one sentence.
- Gamified badges. This is a product for people in danger; confetti is obscene here.
