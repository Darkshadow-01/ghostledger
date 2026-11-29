# GhostLedger Exposure Finder & Expanded 100-Site Catalog

GhostLedger transitions to a focused web-only privacy platform by removing the legacy Android module, introducing a Have I Been Pwned-style breach exposure finder with two-tier visibility controls, and expanding the removal catalog from 67 to ~100 brokers, social platforms, and search engines.

## User Review & Critical Decisions

> [!IMPORTANT]
> **Confirmed Decisions from Clarification**
> - **Confirmed Decision 1 — Navigation Placement**: Add **Exposure** as a primary top-bar and mobile bottom-bar tab placed directly after **Dashboard**, keeping **Dashboard** as the default landing view.
> - **Confirmed Decision 2 — Unified 100-Site Catalog**: Render Data Brokers, Social Platforms, and Search Engines inside a single unified catalog grid with interactive category filter chips (`All`, `People Search`, `Reverse Phone`, `Public Records`, `Identity & Social`, `Social Platforms`, `Search Engines`).
> - **Confirmed Decision 3 — Free HIBP Fallback Parser**: When no paid HIBP API key is configured, the fallback paste-back box accepts both raw HIBP JSON exports and plain-text pasted breach lines/names from the free HIBP web lookup.
> - **Environment Note (`pnpm` vs `npm`)**: The container environment provides `npm`, `bun`, `node`, and `tsx` (`pnpm` is not pre-installed), so verification gates (`lint`, `build`, `security:scan`, and `node:test` via `tsx`) will execute cleanly via `npm run` / `tsx`, and we will report the exact observed command output.

## 1. Overview & Core Concept

- **What It Does**: Adds an end-to-end encrypted **Exposure Finder** workspace alongside the existing broker opt-out ledger. Users can check email addresses for known data breaches (via a stateless server-side HIBP v3 proxy when an API key is configured, or via a guided free HIBP web lookup + paste-back parser when unconfigured), choose between HIBP's two visibility postures, and jump straight into removing personal exposure across ~100 data brokers, major social platforms, and search engines.
- **Target Audience / Persona**: Privacy-conscious individuals auditing where their personal information lives online and tracking formal removal requests with cryptographic proof.
- **Key Value**: Combines breach awareness, guided visibility/suppression choices, and actionable ~100-site removal workflows inside one client-encrypted vault without ever storing plaintext email queries or breach records on the server.

## 2. User Experience & Visual Design

- **Key User Flows**:
  1. **Navigation & Entry**: From the 52px sticky top bar (or 4-slot mobile bottom bar), users select **Exposure** right after **Dashboard**.
  2. **Breach Lookup (Dual Mode)**:
     - *Configured Key Mode*: User submits an email address; the client queries the authenticated, rate-limited breach proxy. Results populate encrypted vault findings (breach title, breach date, exposed data classes) or show a clean zero-breach state.
     - *Unconfigured Free Mode*: When the server reports no HIBP API key is configured, the view displays a direct link to the official HIBP account lookup for that email plus a flexible paste-back box accepting either pasted HIBP breach text/names or HIBP JSON.
  3. **Two-Tier HIBP Visibility Control**:
     - **Option 1 — Private Visibility**: *"Hide from public search — records kept, you can still see yours privately"*. Findings remain encrypted inside the user's vault, accompanied by a direct deep link to HIBP's email-verified opt-out portal (`https://haveibeenpwned.com/OptOut`) so the user can complete the web-only verification flow.
     - **Option 2 — Permanent Suppression**: *"Hide + delete your breach records — address kept only to block future breaches"*. Clearly labeled **Permanent**. Confirming deletes stored breach findings for that address and stores only a one-way `sha256(normalizedEmail)` suppression marker with timestamp (`suppressed_since`). Subsequent checks against that address immediately return `{ suppressed_since: <date> }` and never store breach details again.
  4. **Category Cross-Linking & Catalog Action**: Interactive category chips inside the Exposure view link directly back into the unified ~100-site Dashboard catalog pre-filtered to **Social Platforms**, **Search Engines**, or broker categories, where each entry uses the existing scan → opt-out → SHA-256 proof removal workflow.
- **Visual Identity & Theme**:
  - Preserves GhostLedger's Obsidian (`#09090B` canvas) dark mode and Alabaster/Cobalt light mode with existing `Inter Variable` + `Geist Mono Variable` tabular typography (`tabular-nums` on all breach dates, counts, and timestamps).
  - Follows single-elevation flat surfaces with subtle 1px hairline borders (no nested card shadows or decorative status dots), clean unboxed metadata separated by `·` dividers for breach dates and data classes, and interactive segmented/chip buttons strictly for real category filters and radio controls.
- **Interactive Feedback & Motion**:
  - Loading skeleton rows while breach queries run, clear inline 429 rate-limit retry countdown notices, empty/suppressed states with explicit copy, and smooth sub-200ms transitions respecting `prefers-reduced-motion`.

## 3. Key Product Decisions & Trade-Offs

- **Stateless Breach Proxy + Free Web Fallback**:
  - *Chosen Approach*: Proxy HIBP v3 API calls on the Express server with an identifying `User-Agent` and `hibp-api-key` from environment config, returning `{ configured: false }` when no key is set so the client gracefully switches to the free HIBP web link + paste-back parser.
  - *Why*: HIBP's v3 API lacks browser CORS headers, rejects missing `User-Agent` headers with `403`, and requires a paid key; keeping the key server-side protects credentials while keeping the app 100% functional without a paid subscription.
  - *Alternatives Considered*: Calling HIBP directly from the browser (fails CORS and exposes keys) or blocking the feature when unconfigured (degrades out-of-the-box utility).
- **Zero Server-Side Email Persistence**:
  - *Chosen Approach*: Neither SQLite nor security event logs record the queried email address during breach lookups; breach findings and one-way SHA-256 suppression markers live strictly inside the client-encrypted `VaultData` envelope.
  - *Why*: Preserves GhostLedger's zero-server-PII architecture even when querying external breach feeds.
- **Schema v5 Backwards Compatibility**:
  - *Chosen Approach*: Extend `VaultData` with an optional `exposure` object (`{ findings, visibility, suppression }`) while keeping `schema_version: 5` and normalizing older vaults on decrypt to `{ findings: [], visibility: 'private', suppression: null }`.
  - *Why*: Existing encrypted vaults unlock seamlessly with zero migration friction or data loss.
- **Strict URL Verification Honesty**:
  - *Chosen Approach*: Append ~33 major search engines and social/web platforms with verified official privacy/removal URLs where confirmed, and explicitly tag any unconfirmed removal endpoints as pending inspection (`verify URL`) rather than marking unverified URLs as verified.
  - *Why*: Prevents broken opt-out journeys and maintains audit credibility across the ~100-site catalog.

## 4. Technical Architecture & Data Strategy *(Technical Reference)*

```
┌────────────────────────────────────────────────────────────────────────────┐
│                        Browser (Svelte 5 SPA + WebCrypto)                  │
│                                                                            │
│  ┌──────────────┐   ┌────────────────────┐   ┌──────────────────────────┐  │
│  │ TopBar /     │◄─►│ ExposureView       │◄─►│ Dashboard Catalog (~100) │  │
│  │ MobileBar    │   │ - Breach Lookup    │   │ - Category Filter Chips  │  │
│  │ (Exposure)   │   │ - Paste-Back Parse │   │ - Scan/Opt-Out/Proof     │  │
│  └──────────────┘   │ - 2-Tier Visibility│   └────────────┬─────────────┘  │
│                     └─────────┬──────────┘                │                │
│                               │                           ▼                │
│                     ┌─────────▼───────────────────────────▼─────────────┐  │
│                     │ Encrypted VaultData (schema_version: 5, AES-GCM)  │  │
│                     │  • records (~100 brokers/platforms/search)        │  │
│                     │  • exposure { findings, visibility, suppression } │  │
│                     └───────────────────┬─────────────────────────────┘  │
└─────────────────────────────────────────┼──────────────────────────────────┘
                                          │ HTTPS + HttpOnly Cookie + CSRF
┌─────────────────────────────────────────▼──────────────────────────────────┐
│                     Express Security Server & SQLite                       │
│                                                                            │
│  ┌────────────────────────────────────┐   ┌─────────────────────────────┐  │
│  │ GET /api/exposure/breaches?email=… │   │ PUT /api/vault              │  │
│  │ - requireAuth + ~10 req/min limit  │   │ - Stores opaque ciphertext  │  │
│  │ - Stateless (no DB/log of email)   │   │ - Zero plaintext breach PII │  │
│  │ - Missing key → { configured:false}│   └─────────────────────────────┘  │
│  └─────────────────┬──────────────────┘                                    │
└────────────────────┼───────────────────────────────────────────────────────┘
                     │ Server-side fetch (hibp-api-key + User-Agent)
                     ▼
      ┌──────────────────────────────────┐
      │ Have I Been Pwned API v3         │
      │ 200 → findings | 404 → [] | 429  │
      └──────────────────────────────────┘
```

- **Data Model & State**:
  - `BrokerCategory` adds `'social_platform'` and `'search_engine'` alongside existing broker categories, bringing total catalog entries from 67 to ~100 while reusing `BrokerRecord`, the existing state machine, and SHA-256 evidence proofs unchanged.
  - `VaultData` adds optional `exposure`:
    - `findings`: normalized breach entries (`title`, `domain`, `breach_date`, `data_classes`, `description`, `source`).
    - `visibility`: `'private'` | `'suppressed'`.
    - `suppression`: `null` | `{ email_sha256: string; suppressed_since: number }` (enforcing permanent deletion of findings on Option 2 while keeping only the one-way digest to intercept future checks).
  - Removal of the obsolete Android module and exclusion cleanup keeps the workspace focused on the web + Express + Rust security architecture.
- **Interactive Component & State Mapping**:
  - **Breach Check Action**: Checks local `suppression` hash first; if matched, immediately displays `{ suppressed_since }` without recording findings. Otherwise queries the backend proxy; handles `configured: false` by switching to the free HIBP deep link + paste-back parser, `404` as empty clean result, and `429` with the server-forwarded `retry-after` guidance.
  - **Paste-Back Parser**: Accepts either HIBP JSON arrays/objects or multi-line pasted breach summaries/names, deduplicates against existing findings, and saves into the encrypted vault.
  - **Visibility Radio Switch**: Switching to Option 1 keeps encrypted findings and exposes the HIBP `/OptOut` guided deep link; confirming Option 2 clears `findings`, computes `sha256(normalizedEmail)`, writes `suppression`, records an audit entry, and persists the updated ciphertext.
  - **Category Chip Handoff**: Clicking a category chip in the Exposure view sets the active Dashboard category filter and navigates straight into the filtered ~100-site catalog.
- **Security Safeguards**:
  - `HIBP_API_KEY` stays strictly server-side in `process.env` (declared empty in `.env.example`, never exposed to client bundles).
  - Breach proxy enforces authenticated sessions, CSRF/CORS posture, strict email validation, ~10 requests/min rate limiting, `429` `Retry-After` forwarding, and zero server-side logging or database storage of queried emails.
  - Client/vault suppression markers use irreversible SHA-256 digests (`sha256(email)`) and never retain breach records once permanent deletion is selected.
