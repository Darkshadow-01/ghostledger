# GhostLedger

Local-first privacy and data-removal workspace. Your identity data lives only in an
encrypted browser vault (WebCrypto AES-256-GCM) — the server stores **zero PII**: accounts
carry no name, email-in-profile, city, or aliases, and every broker record, evidence file
and audit entry stays client-side until *you* sync the encrypted envelope.

## What's in the box

- **Broker catalog** — 100 audited entries: **67 verified / 33 retired / 0 pending**.
  Every row carries a dated evidence note (live content-confirmed opt-out, official link,
  or Wayback snapshot); `retired` and bot-walled-without-corroboration endpoints are
  excluded from the assisted slice.
- **MV3 assisted opt-out extension** — **37-broker** slice across exactly **45 exact-match
  host permissions**; `permissions` is exactly `["activeTab", "scripting"]` (no
  `<all_urls>`, no `storage`, no `tabs`, no `webRequest`). The flow DSL has **no `solve`
  operation**: every CAPTCHA and email-verification gate becomes a `pause_for_human`, and
  no submit-shaped click can run without one. The exact host/id sets are asserted in
  `extension/guards.test.ts` — a broadened or extra host fails the suite.
- **TOTP MFA** with recovery key, session list, and auto-lock.
- **Hash-chained audit ledger** — every mutation appends a SHA-256 chained entry;
  `verifyLedgerChain` re-verifies the whole history.
- **ZIP export / restore** — export downloads `manifest.json` + `ledger.json` +
  `profile.json` + evidence images; restore requires the account password **and** the
  exact word `RESTORE`, and verifies entry bounds, per-file evidence SHA-256 and the
  audit hash chain *before* anything is written.
- **Zero-PII recheck alerts** — opt-in digests computed server-side from opaque broker
  ids; no profile fields ever leave the vault.

## Run locally

**Prerequisites:** Node.js. No API keys — everything runs locally.

```bash
npm install
npm run dev          # http://localhost:3000 (defaults; optional env in .env.example)
```

Production-style run:

```bash
npm run build        # vite build -> dist/
npm start            # serves dist/ (NODE_ENV=production)
```

Optional environment (`APP_URL`, `DB_PATH`, `HIBP_API_KEY`, SMTP, …) is documented in
[`.env.example`](.env.example); every variable has a working default.

## Gates (all green at v1.0.0)

```bash
npm test                              # 314 tests / 79 suites (guards + catalog + vault + server)
npm run lint                          # svelte-check + tsc --noEmit: 0 errors, 0 warnings
npm run build                         # vite build
npm run security:scan                 # zero exposed files / secret leaks / unsafe DOM sinks
npm run eval:extension                # MV3 browser eval, offline fixtures: 79 checks / 74 flows
npx tsx tasks/e2e-stage1.ts           # Stage 1 regression (9 steps)
npx tsx tasks/e2e-stage2-extension.ts # SPA + MV3 extension E2E (7 steps)
npx tsx tasks/smoke-stage1.ts         # manual-flow smoke incl. TOTP MFA (7 steps)
npx tsx tasks/e2e-stage2-6-custom.ts  # custom-broker lifecycle E2E (8 steps)
npx tsx tasks/e2e-stage2-7-restore.ts # ZIP export/restore browser E2E (11 steps)
```

Every E2E runs against a temp DB under `/tmp/opencode` and tears it down in `finally`;
`.data/ghostledger.db` is never touched.

### The one manual check

Chrome grants `activeTab` only from a real human toolbar click, which no automation can
fake — so exactly **one manual step** exists: load `extension/` unpacked, run an assisted
check, and click the GhostLedger toolbar icon when the tab asks for it. The full procedure
and the evidence for why it cannot be automated are in
[`tasks/extension-notes.md` §4](tasks/extension-notes.md). Everything else in the
extension is machine-verified by the gates above.

## Docs

- [`THREAT_MODEL.md`](THREAT_MODEL.md) — assets, adversaries, mitigations
- [`tasks/extension-notes.md`](tasks/extension-notes.md) — permission rationale, safety
  rules, the manual check, recorded gate counts
- [`docs/auth-kdf-migration.md`](docs/auth-kdf-migration.md) — password/recovery KDF
  iteration policy and migration phases
- [`tasks/plan-stage2-*.md`](tasks/) — stage-by-stage plans and decisions
