# Capability Map: GhostLedger Account Auth — Reference Design

Approved: 2026-11-21 (amendment: real sign-up attempts on competitor sites, ≤10 tries per site)

| Module id | Responsibility | Depends on |
|---|---|---|
| `teardown` | Crawl + document all six competitors (DeleteMe, Incogni, PrivacyDuck, Kanary, Optery, Removaly) across every public surface — marketing, pricing, onboarding, auth, dashboard, profile, settings, billing, mobile web — as a written teardown with per-screen findings. Includes real sign-up attempts (see `SPEC-teardown.md`). | — |
| `auth-design` | FigCraft reference design: Sign Up, Sign In, User Profile screens + revise existing pages still showing passphrase/Unlock (page 04 Setup passphrase section → account/recovery; page 05 Unlock modal → Sign In), grounded in teardown findings, WCAG AA + zero-egress copy. | `teardown` |

**Build order:** `teardown` → `auth-design`

**Not in this initiative:** implementing account auth in `apps/web` — separate initiative, gated on design approval.

Specs: `docs/SPEC-teardown.md`, `docs/SPEC-auth-design.md`.
