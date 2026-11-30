# GhostLedger — Stage 2.5 Plan: Competitive Catalog Scale & Custom Brokers

Approved at HEAD `50fb9f8` (Stage 2 gates green). This document is the record of the
approved plan; execution follows Red-Test → Minimal Fix → Green.

---

## 0. Ground truth (verified by inspection, not assumption)

| Fact | Where |
|---|---|
| Catalog already contains **10 more `spec_status: 'verified'` brokers** beyond the current extension slice of 5 | `src/lib/brokers.ts` |
| Eval iterates `Object.keys(SPECS)` — adding specs scales flows/checks automatically; `runs === SPEC_KEYS.length * 2` | `extension/evals/eval-browser.ts:226,233` |
| Hardcoded-5 breakpoints that MUST change | `extension/guards.test.ts:309-315` (slice test), `:328-335` (manifest hosts test), `tasks/e2e-stage2-extension.ts` (control asserts `!brokers.includes('fastpeoplesearch')`) |
| Drift suite reads `brokers.ts` **source text** per `SPEC_KEYS` id and enforces URLs, pause gates vs `requires_*` flags, and fills vs `required_fields` | `extension/guards.test.ts:241-307` |
| Fixtures are broker-generic (markup derived from `SPECS[id]`; gate-first derived from first flow step; shared element ids `#optout-form/#captcha-widget/#email-link/#of-submit`) | `extension/evals/fixtures.ts` |
| Extension injection into a tab requires **host_permissions** (activeTab is not granted by `tabs.create`) | Stage 2 empirical + `background.js` |
| Vault plaintext parse is a bare `JSON.parse as T` — an added optional key round-trips with **no migration code** | `src/lib/crypto.ts` |
| `VaultData.schema_version: 5` is additive-optional → **no version bump** | `src/types/ghostledger.ts:145-152` |
| `mutateBrokerState` resolves specs via `getBrokerSpec` → custom ids throw `Unknown broker` unless resolved | `src/lib/account-vault.ts` |
| `sanitizeHttpsUrl` accepts `https://127.0.0.1/` and `https://169.254.169.254/` — loopback/metadata denial does not exist yet | `src/lib/sanitize.ts:7-19` |
| `exportVaultZipBundle` iterates `vault.records` only; **`vault.custom_brokers` is not exported** | `src/lib/zip.ts` |
| `buildBrokerDossierPdf` / `generateLegalNotice` are spec-driven (no catalog import) — work for custom specs once App resolves them | `src/lib/pdf.ts`, `src/lib/notices.ts` |
| `BrokerDetailView.jurisdiction` is a user selector defaulting `'ccpa'`, not derived from spec | `src/components/BrokerDetailView.svelte` |
| `DashboardView` pending logic counts `spec_status !== 'verified'` → a `'custom'` status would be miscounted as pending | `src/components/DashboardView.svelte:111-113` |
| Smoke launches plain `chromium.launch()` (no extension) → assisted button hidden → **smoke must stay 7/7 untouched** | `tasks/smoke-stage1.ts` |
| `PauseModal` assisted button is pong-driven (`assistedSupported.includes(spec.id)`) → new slice brokers get it free; custom ids never will | `src/components/PauseModal.svelte`, `src/lib/extension.ts` |

---

## 1. Wave A — Extension slice 5 → 15 (eval-first, offline)

### 1.1 The 10 additional brokers (all already `verified` in the catalog — zero catalog edits)

| # | id | name | flow_type | captcha | email_verify | required_fields | host(s) |
|---|---|---|---|---|---|---|---|
| 1 | `intelius` | Intelius | `email_verify` | ✓ | ✓ | first,last,email,state | `www.intelius.com` |
| 2 | `peoplelooker` | PeopleLooker | `email_verify` | ✗ | ✓ | first,last,email | `www.peoplelooker.com` |
| 3 | `fastpeoplesearch` | FastPeopleSearch | `profile_url` | ✓ | ✓ | email | `www.fastpeoplesearch.com` |
| 4 | `truepeoplesearch` | TruePeopleSearch | `captcha_gate` | ✓ | ✗ | email | `www.truepeoplesearch.com` |
| 5 | `ussearch` | USSearch | `email_verify` | ✓ | ✓ | first,last,email,state | `www.ussearch.com` |
| 6 | `google-results-about-you` | Google (Results about you) | `web_form` | ✗ | ✗ | first,last,email | `www.google.com`, `myactivity.google.com` |
| 7 | `microsoft-bing` | Microsoft Bing | `profile_url` | ✗ | ✓ | email | `www.bing.com` |
| 8 | `yahoo-search` | Yahoo Search | `web_form` | ✗ | ✓ | email | `search.yahoo.com`, `m.privacy.yahoo.com` |
| 9 | `facebook-off-facebook` | Facebook (Off-Facebook activity) | `web_form` | ✗ | ✗ | email | `www.facebook.com`, `accountscenter.facebook.com` |
| 10 | `instagram` | Instagram | `web_form` | ✗ | ✗ | email | `www.instagram.com` |

- **Manifest `host_permissions` becomes exactly 18 hosts** (5 existing + 13 above): still no `<all_urls>`,
  no `storage`; permissions stay `["activeTab","scripting"]`.
- Two picks use the existing `profile_url` FlowType (the codebase spells the third `captcha_gate`,
  not `captcha_gated`) — approved as the highest-exposure remaining verified brokers.

### 1.2 Failing-first sequence (Wave A)

1. **RED — `extension/guards.test.ts`:** slice test → `SPEC_KEYS.length === 15` + explicit sorted id list;
   manifest test → `hosts.length === 18` + explicit per-host match (still rejecting `<all_urls>`/`webRequest`/`tabs`/`storage`).
2. **`extension/specs.js`** — add 10 specs composed from the existing templates. URLs/fields/flags copied
   **exactly** from `brokers.ts` (drift suite enforces). Update the file-header comment (5 → 15).
3. **`extension/evals/fixtures.ts`** — add 19 entries to `HOST_TO_BROKER` (multi-host per broker is already
   supported; canonical `www.` host listed first per broker for stable fixture links). **No HTML changes.**
4. **RED — `npm run eval:extension`** — the 10 new brokers fail `content_unreachable` (no host permission yet):
   recorded evidence that fixtures/evals landed *before* permission wiring.
5. **`extension/manifest.json`** — add the 13 new host entries (18 total). → eval green: **35 checks, 30 flows**.
6. **`tasks/e2e-stage2-extension.ts`** — control swap: `fastpeoplesearch` (now in-slice) → **`radaris`**
   (catalog-only, `pending_inspection`) for the ping assertion and the assisted-button-absence check.
7. **Docs** — `tasks/extension-notes.md`: slice counts 5→15, host table, permission rationale row updated.

No `PauseModal` change (pong-driven), no `brokers.ts` change, no runtime dependency change.

---

## 2. Wave B — Custom user-added brokers (`VaultData.custom_brokers`)

### 2.1 Schema (additive; stored only inside the client-side-encrypted vault — zero server-side plaintext)

```ts
// src/types/ghostledger.ts
export interface CustomBroker {
  id: string;                    // 'custom-<slug>', unique vs BROKER_MAP + other customs
  name: string;                  // trimmed, 1..80 chars
  domain: string;                // hostname of opt_out_url (display + dossier)
  opt_out_url: string;           // https-only, validated by sanitizeCustomBrokerUrl
  jurisdiction: Jurisdiction;    // 'ccpa' | 'gdpr' | 'pdpa'
  recheck_days: number;          // integer 1..365
  created_at: number;
}
export interface VaultData { …; custom_brokers?: CustomBroker[] }  // optional ⇒ legacy vaults parse unchanged
export type SpecVerificationStatus = 'verified' | 'pending_inspection' | 'custom';
export type AuditAction = … | 'custom_broker_added';
```

**Migration/compat:** `decryptVaultJson` is a bare `JSON.parse` → old vaults load with
`custom_brokers === undefined`; every reader uses `vault.custom_brokers ?? []`.
No `schema_version` bump (field is optional and additive). First mutation persists `custom_brokers: []`.

### 2.2 New module `src/lib/custom-brokers.ts` (pure helpers; no session/crypto imports)

- **`sanitizeCustomBrokerUrl(raw): string | null`** — accepts only:
  - `protocol === 'https:'` (kills `file:`, `javascript:`, `data:`, `http:`, `ftp:`, …);
  - hostname **not** an IP literal (rejects all bracketed IPv6 incl. `[::1]`, and IPv4 loopback `127/8`,
    link-local `169.254/16` **incl. metadata `169.254.169.254`**, private `10/8 · 172.16/12 · 192.168/16`,
    CGNAT `100.64/10`, `0/8`, `≥224` multicast/reserved);
  - hostname not a bare/decimal-numeric form, not `localhost`/`*.localhost`, not suffix `.local`/`.internal`;
  - no userinfo (`@`), length ≤ 2048, must contain a dot (has a TLD).
  Returns normalized `parsed.toString()`. Existing `sanitizeHttpsUrl` stays untouched.
- **`customToSpec(cb): BrokerSpec`** — `spec_status: 'custom'`, `category: 'people_search'`,
  `flow_type: 'web_form'`, `url_base = search_url = https://${cb.domain}`, `opt_out_url = cb.opt_out_url`,
  `recheck_days`, `requires_captcha: false`, `requires_email_verification: false`,
  `required_fields: []`, `region` from jurisdiction (`ccpa→US`, else `Global`), honest `notes`.
- **`validateCustomBrokerInput(params)`** — name bounds, URL via the sanitizer, `jurisdiction ∈ union`,
  `recheck_days` integer 1..365; derives `domain = new URL(url).hostname.toLowerCase()`.
- **`resolveSpec(vault, id)`** = `BROKER_MAP[id] ?? customToSpec(findCustom(vault, id))`;
  **`listEffectiveSpecs(vault)`** = `BROKER_SPECS + listCustomSpecs(vault)`; slug id with collision suffix.

### 2.3 Wiring (minimal diff, existing seams)

| File | Change |
|---|---|
| `account-vault.ts` | **`addCustomBroker(session, params)`**: validate → unique id → append `custom_brokers` (init `[]`) → create initial `records[id]` → audit `custom_broker_added` (summary = broker name only, no PII) → return session. `mutateBrokerState` → `getBrokerSpec(id) ?? customToSpec-from-vault` (single shared fix for every state transition/evidence path). |
| `App.svelte` | Derived `specMap` (catalog + customs) replacing the 13 `getBrokerSpec(...)` lookups; pass `specs = listEffectiveSpecs(session.vault)` to `DashboardView`. |
| `DashboardView.svelte` | New props `specs` + `onAddCustomBroker`. Use `specs` for the visible list; `pendingTotal` counts `=== 'pending_inspection'` only; visible filter keeps **verified + custom** when the pending toggle is off. Compact "Add custom broker" form: name, opt-out URL, jurisdiction select, recheck days. |
| `BrokerDetailView.svelte` | Preselect `jurisdiction` from `spec.jurisdiction` when present (existing tabs / `'ccpa'` default unchanged for catalog specs). |
| `state-machine.ts` | **No code change** — custom records ride the identical `assertValidTransition` + `validateConfirmationEvidence` (same SHA-256 `confirmed_removed` gate). Proven by test. |
| `notices.ts` | **No code change** (spec-driven) — proven by test with a custom spec + stored jurisdiction. |
| `pdf.ts` | **No code change** (spec-driven) — proven by test: dossier contains custom name + `opt_out_url`. |
| `zip.ts` | Add `custom_brokers: vault.custom_brokers ?? []` to `ledgerPayload` (records/evidence/audit already include custom ids). |
| `PauseModal.svelte` | **No change**: assisted button stays pong-gated → custom brokers always take the manual flow + upload evidence gate; no dynamic host injection; Wave B touches **zero** extension files. |

### 2.4 Failing-first tests (Wave B)

New `src/lib/custom-brokers.test.ts` (+ additions to `zip.test.ts`), all red first:

1. **URL validation table** — reject: `javascript:alert(1)`, `file:///etc/passwd`, `data:text/html,x`,
   `http://plain.example/`, `https://127.0.0.1/x`, `https://[::1]/`, `https://169.254.169.254/latest/meta-data`,
   `https://10.0.0.1/`, `https://192.168.1.1/`, `https://100.64.0.1/`, `https://localhost/`, `https://box.local/`,
   `https://2130706433/`, `https://user:pw@evil.test/`, `''`, >2048 chars.
   Accept + normalize: `https://example.com/opt-out`, `https://SUB.Example.org/path?q=1`, trimmed input.
2. **`customToSpec` derivation** — status `custom`, stored jurisdiction, honest flags, `recheck_days` passthrough.
3. **Vault round-trip + legacy compat** — `addCustomBroker` → entry + `records[id]` + audit + `verifyLedgerChain`
   valid; legacy vault **without** the key reads as `[]` with no throw; encrypt→decrypt round-trip preserves it.
4. **State machine (same gate)** — custom record: `not_scanned→found` with scan evidence; `found→submitted`;
   `confirmed_removed` **throws `MissingConfirmationEvidenceError`** without a post-`submitted_at`
   `after_submit` item and passes with one.
5. **Notices** — `generateLegalNotice` with custom spec returns the stored jurisdiction and the custom name.
6. **ZIP export** — output contains the custom broker definition + its record in `ledger.json`.
7. **PDF** — bytes contain the custom name and endpoint.
8. **Wave A isolation** — custom ids never appear in `SPEC_KEYS` / manifest hosts.

UI wiring is covered by `svelte-check` types + the helper tests; **no smoke/E2E changes** (smoke stays 7/7).

---

## 3. Final gates (recorded counts, run in this order)

```text
npm test                  # 209 + new Wave A/B tests
npm run lint              # svelte-check + tsc
npm run build
npm run security:scan
npm run eval:extension    # expect 35 checks, 30 flows (15 brokers × 2 modes)
npx tsx tasks/e2e-stage1.ts           # 9/9
npx tsx tasks/e2e-stage2-extension.ts # 7/7 (control now radaris)
npx tsx tasks/smoke-stage1.ts         # 7/7, untouched
```

Hygiene: no `chrome.storage` in `extension/`; manifest asserted by test (`activeTab`+`scripting`,
18 hosts, no `<all_urls>`); `.data/ghostledger.db` untouched; zero temp files; single clean Stage 2.5 commit on `main`.

---

## 4. Locked decisions

1. **The 10 picks** as listed in §1.1 (two `profile_url` brokers retained — highest-exposure verified targets).
2. **Custom category** — derive `category: 'people_search'` + `flow_type: 'web_form'` (form stays lean:
   Name, URL, Jurisdiction, Recheck days).
3. **`spec_status: 'custom'`** union extension + DashboardView filter fixes (`pendingTotal` strictly
   `=== 'pending_inspection'`; verified + custom visible by default).
4. **Audit action `custom_broker_added`** (name-only summary, zero PII, hash-chain verified).
5. **Non-goals (deferred):** custom-broker edit/delete, `CommandLauncher`/`ExposureView` custom listings,
   browser-E2E for the add-form (smoke count stays 7/7).

**Out of scope by design:** no extension file changes in Wave B, no `<all_urls>`/`storage` ever,
no server-side custom-broker plaintext (vault is client-encrypted end to end), no change to
evidence hashing/validation gates.
