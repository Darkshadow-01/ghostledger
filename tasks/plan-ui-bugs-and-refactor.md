# GhostLedger — UI bugs, clarity pass, and view split (Wave 0 plan)

Status: approved. Repo: `Documents/Projects/ghostledgergoogle`. Base: `main` @ `16752ff` (v1.2.0).

Invariants: `.data/ghostledger.db` never opened/seeded; zero server-side plaintext PII; CSP/Trusted Types/SRI/security:scan stay green; data values (`confirmed_removed`, `after_submit`) are never renamed — display copy only; `data-testid` and existing `aria-label`s stay stable unless noted.

## Wave 1 — verified bugs and failing-first tests

| # | Bug | Evidence | Test |
|---|---|---|---|
| 1 | Undefined CSS tokens | `DashboardView.svelte:596,607,614,630,651`; `BrokerDetailView.svelte:941,952,960,977,1004`; `index.css` has no `--border` / `--bg-input` | `src/lib/css-tokens.test.ts` scans `var(--token)` against declarations |
| 2 | Custom labelled "Pending Inspection" | `DashboardView.svelte:792,823,890`; `CommandLauncher.svelte:148-153`; `BrokerDetailView.svelte:380-385` | `src/lib/brokers.test.ts` — `specStatusLabel()` table |
| 3 | Raw IDs in Proof | `LedgerView.svelte:35`; `App.svelte:707-712`; `effectiveSpecs` at `App.svelte:160` | `src/lib/case-file.test.ts` — `resolveBrokerName()` |
| 4 | Category counts disagree | `ExposureView.svelte:93,270,321` vs `DashboardView.svelte:154-165` | `src/lib/brokers.test.ts` — `countByCategory()` |
| 5 | Nav order mismatch | `TopBar.svelte:23-26` vs `MobileBottomBar.svelte:29-70` | `src/lib/routes.test.ts` — `NAV_ITEMS` order |
| 6 | Package name | `package.json:2`, `package-lock.json:2,8`, `bun.lock:6` | `src/lib/package-name.test.ts` |

Fixes: defined tokens; one `specStatusLabel()`; `specs` prop into `LedgerView`; `countByCategory()` + `specs` into `ExposureView`; shared `NAV_ITEMS`; rename package + locks.

## Wave 2 — clarity, copy, demo

- Merge KPI strip (`:404-437`), exposure bar (`:439-459`), risk card (`:460-502`) into `DashboardSummaryBand`; keep `aria-label="Exposure risk score"` (5 E2E suites depend on it). Keep `"Unified Exposure Risk Score"` or update `smoke-stage1.ts:130` intentionally.
- Family explainer (`:512-519`) → `<details>`; delete duplicate ⌘K (`:552-558`); add primary CTA "Start with Top 5 High-Risk Brokers" on the existing sweep path.
- Display-only copy: `confirmed_removed`→Confirmed Removed, `after_submit`→Removal Proof, `%PDF-1.4`→PDF Dossier, `A= O= B=`→"Technical details", `Batch Pre-Flight`→Check Readiness, `Verified spec`→Verified.
- `src/lib/format-date.ts`: `formatRelative` ("3 days ago"), `formatDue` ("Due in 12 days"), local timezone; ISO retained in technical details.
- Demo mode `VITE_DEMO_MODE=1` only, default off: Sign-In "Load Demo (Sherry Verma)", client-side seed through existing vault APIs, "Demo data · not live" banner + Reset, identifier summary, "Open live search" → `spec.search_url` in a new tab. No new endpoint, no server PII. Demo DB: `/tmp/opencode/ghostledger-demo.db`.

## Wave 3 — split map (verbatim moves, one commit per view)

| File | Lines | Targets |
|---|---:|---|
| `ProfileView.svelte` | 1698 | `ProfileForm`, `SecuritySessionsPane`, `BackupRestorePane`, optional `MfaSettingsPane` |
| `BrokerDetailView.svelte` | 1044 | `EvidenceGallery`, `LegalNoticePanel`, `ReplyAnalyser`, `CustomBrokerEditor` |
| `DashboardView.svelte` | 958 | `DashboardSummaryBand`, `BrokerCatalogTable`, `CustomBrokerForm` |
| `AuthViews.svelte` | 1276 | `SignInView`, `SignUpView`, `RecoveryResetView`, optional `MfaChallengeView` |

Rules: parent owns state/handlers, children take props/callbacks; keep every `data-testid`/`aria-label`/route id; run the view's E2E after each split.

## Gates

- After Wave 1: `npm test && npm run lint && npm run build`.
- After Wave 2: above + `security:scan` + `e2e-stage1`, `e2e-stage2-6-custom`, `e2e-stage2-7-restore`, `smoke-phase2`.
- After Wave 3: full gate + `VITE_EXPERIMENTAL_EXTENSION=1` extension E2E + `import-graph.test.ts` (0 cycles) + DB mtime unchanged + clean `git status`.
