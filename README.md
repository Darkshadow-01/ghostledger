# GhostLedger

**A local-first privacy compliance vault.** Your identity data lives only in an encrypted
browser vault (WebCrypto AES-256-GCM). The server stores **zero PII**: an account carries a
login email and opaque ciphertext, nothing else. Every broker record, evidence file and
audit entry stays client-side until *you* sync the encrypted envelope.

GhostLedger is three things, and only these three:

1. **Zero-Knowledge Privacy Compliance Vault** — profile, broker state, evidence and audit
   history encrypted on the client; the server cannot read any of it.
2. **Evidence-Gated Removal Tracker** — a broker can only advance to `confirmed_removed`
   with a stored `after_submit` proof whose SHA-256 verifies. The state machine refuses
   unsupported claims.
3. **CCPA / GDPR / PDPA Legal Dossier Engine** — jurisdiction-aware statutory notices, a
   visual `%PDF-1.4` evidence dossier with embedded Before/After captures, a response
   countdown anchored to your submission date, and a ready escalation path when a broker
   misses its legal window.

There is **no live broker automation**, and the product does not claim any. See
[`docs/PIVOT-MEMO.md`](docs/PIVOT-MEMO.md) for the live-spike result that settled that.

## What's in the box

- **Broker catalog** — 100 audited entries: **67 verified / 33 retired / 0 pending**.
  Every row carries a dated evidence note (live content-confirmed opt-out, official link,
  or Wayback snapshot). The dashboard separates **data brokers** (third-party removal
  targets) from **search & social guides** (self-service deletion links) so counts never
  imply work that does not exist.
- **Evidence-gated state machine** — `found → submitted → awaiting_email → confirmed_removed`
  only with valid proof; `reappeared` and overdue rechecks are first-class states.
- **Visual legal dossiers** — pure-TypeScript `%PDF-1.4` output with real JPEG/PNG
  Before/After images embedded as `/XObject /Image` streams, plus each file's
  `origin` (`extension_capture`, `uploaded_screenshot`, `self_attested_receipt`) and
  SHA-256. Oversized or undecodable images degrade to a labelled hash-only line.
- **Statutory deadline countdown** — 45 days (CCPA/CPRA) and 30 days (GDPR, PDPA) computed
  from `submitted_at`; "Days remaining" flips to **"Statutory Violation — Escalation
  Ready"** with a `mailto:` that carries no profile PII (the dossier carries identity).
- **TOTP MFA** with a locally generated QR (no network request), recovery key, session
  list, and auto-lock.
- **Hash-chained audit ledger** — every mutation appends a SHA-256 chained entry;
  `verifyLedgerChain` re-verifies the whole history.
- **ZIP export / restore** — `manifest.json` + `ledger.json` + `profile.json` + evidence
  images; restore requires the account password **and** the exact word `RESTORE`, and
  verifies entry bounds, per-file evidence SHA-256 and the audit chain before writing.
- **Zero-PII recheck alerts** — opt-in digests computed server-side from opaque broker ids.
- **Experimental MV3 form assistant (off by default)** — a human-gated flow engine that
  was validated against **offline fixtures only**. It cannot complete a live broker form
  (Phase 3 live spike: 0/5). It is retained for research, hidden from the production UI,
  and enabled only with `VITE_EXPERIMENTAL_EXTENSION=1`.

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

## Gates (all green at v1.1.0)

```bash
npm test                              # 433 tests / 107 suites
npm run lint                          # svelte-check + tsc --noEmit: 0 errors, 0 warnings
npm run build                         # vite build
npm run security:scan                 # zero exposed files / secret leaks / unsafe DOM sinks
npm run eval:extension                # offline fixture eval: 80 checks / 74 flows
npx tsx tasks/e2e-stage1.ts           # Stage 1 regression (9 steps)
npx tsx tasks/e2e-stage2-6-custom.ts  # custom-broker lifecycle E2E (8 steps)
npx tsx tasks/e2e-stage2-7-restore.ts # ZIP export/restore browser E2E (11 steps)
npx tsx tasks/smoke-phase2.ts         # Phase 2 smoke
```

The experimental extension has its own suite, and needs an opt-in build:

```bash
VITE_EXPERIMENTAL_EXTENSION=1 npm run build
npx tsx tasks/e2e-stage2-extension.ts # SPA + MV3 extension E2E (7 steps)
```

Every E2E runs against a temp DB under `/tmp/opencode` and tears it down in `finally`;
`.data/ghostledger.db` is never touched.

## Docs

- [`docs/PIVOT-MEMO.md`](docs/PIVOT-MEMO.md) — why live automation was dropped
- [`docs/PHASE5-VERIFICATION.md`](docs/PHASE5-VERIFICATION.md) — the quality-pass gate record
- [`THREAT_MODEL.md`](THREAT_MODEL.md) — assets, adversaries, mitigations
- [`tasks/extension-notes.md`](tasks/extension-notes.md) — extension permission rationale
  and safety rules (research artifact)
- [`docs/auth-kdf-migration.md`](docs/auth-kdf-migration.md) — password/recovery KDF policy
