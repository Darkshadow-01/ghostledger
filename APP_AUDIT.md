# GhostLedger — App Audit (v1.1.0)

*A concise, plain-English + technical review of what GhostLedger does, where it shines, where it falls short, and how to make its UI and codebase sharper. (~5 min read)*

---

## 1. What Is GhostLedger?

**In plain English:** GhostLedger is a private, encrypted "paper-trail vault" for getting your personal data deleted from data-broker websites (like Whitepages or Spokeo). Instead of promising magic one-click removal, it helps you track which sites have your info, save tamper-proof Before/After screenshots, count down legal response deadlines, and export a ready-to-send legal PDF dossier if a company ignores you.

**Under the hood (for coders):**
- **Frontend:** Svelte 5 (runes), Tailwind CSS v4, TypeScript, Vite 8.
- **Backend:** Express 4 + Node's built-in `node:sqlite` (`DatabaseSync`) — zero external DB server.
- **Security:** Client-side WebCrypto `AES-256-GCM` encryption + `PBKDF2` (600k iterations). Server stores only your login email, scrypt auth verifier, and opaque encrypted blobs (**zero server-side PII**).
- **Zero-bloat utilities:** Pure-TypeScript `%PDF-1.4` generator, ZIP export/restore, and local TOTP QR renderer (no third-party network calls).

---

## 2. Core Features & Functions

| Area | What it does (User view) | How it works (Technical view) |
| --- | --- | --- |
| **Encrypted Vault & Auth** | Sign up, lock/unlock vault, set up 2FA (authenticator app), rotate recovery key, auto-lock on idle, manage active sessions. | `AES-256-GCM` envelopes (`account_envelope` + `vault_envelope`), `HKDF`-encrypted TOTP secrets at rest, CSRF + strict CORS + CSP headers. |
| **Broker Catalog & Cases** | Tracks 100 audited entries (67 verified, 33 retired) split honestly into **Data Brokers** vs. **Search & Social Guides**, plus custom user-added brokers. | `src/lib/brokers.ts` + `custom-brokers.ts`. Guided multi-broker "sweeps" and pre-flight checks verify required profile fields before starting. |
| **Evidence-Gated Workflow** | Moves a case from *Not Scanned → Found → Submitted → Confirmed Removed*. Refuses to mark a broker "removed" without proof. | Strict state machine (`state-machine.ts`) requires a stored `after_submit` screenshot/receipt with a valid `SHA-256` hash. |
| **Legal Notices & PDF Dossier** | Generates CCPA/CPRA (45d), GDPR (30d), and PDPA (30d) deletion letters, tracks statutory deadlines, and flags overdue brokers as **"Statutory Violation — Escalation Ready"**. | Pure-TS `%PDF-1.4` builder (`pdf.ts`) embeds Before/After images, origin tags, and SHA-256 hashes. `mailto:` escalation links omit PII. |
| **Tamper-Evident Proof Log** | Printable chronological "Case File" showing every action and whether history has been altered. | Hash-chained `audit_log` (`SHA-256` linking each entry to the previous) verified client-side via `verifyLedgerChain`. |
| **Breach Exposure Check** | Checks if your email appeared in data breaches (Have I Been Pwned) and calculates an Exposure Risk Score. | Stateless server proxy (when `HIBP_API_KEY` is set) or manual paste fallback; supports permanent one-way hash suppression. |
| **Backup, Restore & Alerts** | Export full ZIP backup (JSON + evidence images) or encrypted `.glvault`; optional email reminders when rechecks are due. | Restore requires password + typing `RESTORE` and re-verifies every file's SHA-256 and ledger chain. Recheck digests send zero PII. |

---

## 3. What Works Really Well (Strengths)

- **Genuinely strong security posture:** True zero-knowledge client encryption, encrypted TOTP seeds, rate limiting, exposed-file guards, and a documented `THREAT_MODEL.md`.
- **Radical honesty:** After live tests showed browser automation failed on real broker sites, the team pivoted cleanly instead of shipping fake automation (`docs/PIVOT-MEMO.md`).
- **Evidence-first design:** Separating "self-attested receipts" from "uploaded screenshots" and gating `confirmed_removed` behind hashed proof makes the legal output credible.
- **High engineering discipline:** Clean TypeScript, minimal dependencies, dark/light theme support, keyboard command launcher (`⌘K`), reduced-motion support, and 433 automated tests.

---

## 4. Key Limitations

1. **No automated removals:** Every scan, CAPTCHA, form submission, and email verification must be done manually by the user. The experimental Chrome extension (`extension/`) only passed offline fixtures (0/5 on live broker sites) and is hidden behind a build flag.
2. **Self-hosted / single-node architecture:** Built on local SQLite (`node:sqlite`, still evolving in Node 22) and requires your own SMTP setup for password resets and recheck digest emails (without SMTP, reset emails aren't delivered).
3. **Breach checks need a paid key or manual copy-paste:** Live HIBP lookups require configuring `HIBP_API_KEY`; otherwise users must visit HIBP externally and paste results back in.
4. **No multi-user / family vaults:** One vault per account; first name, last name, and email are locked once onboarded.
5. **Known crypto footnote:** The audit ledger hash does not bind each entry's `id` field (logged in `THREAT_MODEL.md` as a known low-severity gap awaiting a vault schema migration).

---

## 5. Concrete Bugs & Rough Edges Found in the Code

| Issue | Where | Impact |
| --- | --- | --- |
| **Missing CSS variables on custom broker inputs** | `DashboardView.svelte` (L596–651), `BrokerDetailView.svelte` (L941–1004) | Inputs use `--border` and `--bg-input`, which are **not defined** in `src/index.css` — causing unstyled/borderless form fields. |
| **Custom brokers mislabeled as "Pending Inspection"** | `DashboardView.svelte` (L821–825, L888–892) | The ternary only checks `'retired'` and `'verified'`, so `'custom'` falls through to *"Pending Inspection"* on the Dashboard. |
| **Raw IDs shown in Proof / Case File** | `LedgerView.svelte` (L35–37) | Looks up names only in `BROKER_SPECS`, ignoring `custom_brokers`, so custom entries display raw internal IDs. |
| **Mismatched category counts** | `ExposureView.svelte` (L93) vs. `DashboardView.svelte` (L161) | Exposure counts all 100 brokers (including 33 retired), while Cases hides retired ones (showing 67) — numbers disagree across tabs. |
| **Desktop vs. mobile nav order mismatch** | `TopBar.svelte` vs. `MobileBottomBar.svelte` | Desktop orders tabs `Exposure → Cases → Proof → Vault`; mobile swaps the first two to `Cases → Exposure → Proof → Vault`. |
| **Leftover package name** | `package.json` (L2) | Still named `"react-example"` despite being GhostLedger built on Svelte 5. |

---

## 6. Constructive Criticism: How to Improve the UI & UX

### For Non-Coders (Clarity & Cognitive Load)
1. **De-clutter the Dashboard above the fold:** Currently a user scrolls past **7 stacked sections** (Header, 4 KPI cards, Exposure bar, Risk Score card, Family explainer paragraph, Category tabs + 4 action buttons, Status tabs + Search) before seeing a single broker row.
   - *Fix:* Merge the Exposure bar + Risk Score into one compact top summary strip, and tuck the *"Data Brokers vs. Guides"* explainer into a `?` tooltip or collapsible hint.
2. **Replace developer jargon with plain English:** Terms like `confirmed_removed`, `after_submit`, `%PDF-1.4`, `A=0 O=0 B=0`, `Batch Pre-Flight`, and `Verified spec` intimidate everyday users.
   - *Fix:* Use human labels (*"Confirmed Removed"*, *"Removal Proof"*, *"PDF Dossier"*, *"Check Readiness"*). Hide the raw risk formula (`A= O= B=`) and full 64-character SHA-256 hashes behind an expandable **"Technical details"** toggle.
3. **Humanize dates & remove duplicate controls:**
   - Timestamps render as raw UTC strings (`2026-12-03 14:22`). Format them in the user's local timezone with friendly relative hints (*"3 days ago"*, *"Due in 12 days"*).
   - Remove the duplicate `⌘K` button on the Dashboard toolbar — it already lives permanently in the sticky `TopBar`.
4. **Make the next step obvious for first-time users:** After onboarding, users land on a 67-row table with no clear starting point. Highlight a single primary CTA (e.g., **"Start with Top 5 High-Risk Brokers"**) to turn overwhelm into momentum.

### For Coders (Maintainability & Architecture)
5. **Break up the giant Svelte components:** Four views are massive monoliths: `ProfileView.svelte` (1,698 lines), `AuthViews.svelte` (1,276), `BrokerDetailView.svelte` (1,044), and `DashboardView.svelte` (958).
   - *Fix:* Split by responsibility (e.g., `ProfileView` → `ProfileForm`, `SecuritySessionsPane`, `BackupRestorePane`; `BrokerDetailView` → `EvidenceGallery`, `LegalNoticePanel`, `ReplyAnalyser`, `CustomBrokerEditor`).
6. **Centralize design tokens and shared selectors:** Fix the missing `--border`/`--bg-input` tokens by adopting shared input utility classes, and pass `effectiveSpecs` (catalog + custom) into `LedgerView` and `ExposureView` so every screen computes counts and names from one source of truth.

---

## 7. Top 5 High-Impact Next Steps

1. **Quick bugfix pass (1–2 hours):** Fix `--border`/`--bg-input`, custom broker Dashboard label, `LedgerView` custom names, `ExposureView` retired-count mismatch, mobile nav order, and `package.json` name.
2. **Simplify the Dashboard hero:** Combine KPIs + Risk Score into one clean header band so the broker list is immediately visible on laptop screens.
3. **Plain-English copy sweep:** Move raw formulas, state-machine identifiers, and full SHA-256 strings behind expandable "Details" disclosures.
4. **Guided "First 5 Brokers" onboarding flow:** Give new users an immediate, low-friction win right after creating their profile.
5. **Refactor monolithic views:** Split `ProfileView`, `AuthViews`, `BrokerDetailView`, and `DashboardView` into focused sub-components before adding any new features.
