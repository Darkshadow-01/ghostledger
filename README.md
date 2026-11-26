# GhostLedger

A **local-first data-broker opt-out vault**: your profile never leaves your
machine, every opt-out you submit is recorded in a hash-chained audit ledger,
and every claimed "removed" state is backed by an on-disk screenshot — not a
checkbox.

## The problem

Ten-plus data brokers publish your name, address, family members and history
to anyone who types it in. Each one has its own opt-out flow — email forms,
CAPTCHA walls, confirmation links — and none of them tell you whether it
actually worked, or whether you got re-listed three weeks later. Doing this
once by hand is a day; keeping it true is forever.

## Core promise

- **Zero PII on any server.** Profiles live only in an encrypted local SQLite
  vault (SQLCipher + Argon2id). The app has no backend — "the cloud" is your
  disk.
- **Evidence-gated accountability.** `confirmed_removed` requires an on-disk
  after-submit screenshot whose hash is re-verified at read time. A claim
  without proof does not advance state.
- **Verifiable history.** Every mutation appends to a hash-chained
  `audit_log` (`prev_hash → entry_hash`); `GET /api/ledger` lets anyone
  verify the chain, and a PDF dossier renders the record for disputes.
- **Human-in-the-loop by construction.** Automation never clicks a submit
  button and never solves a CAPTCHA: it calls `pause_for_human`, awaits your
  decision, and stops on `abort`.

## Architecture

```
Encrypted Vault (SQLCipher)
   └─ Pre-Flight gate (profile completeness, state machine)
        └─ Assisted Runner (Playwright, pause_for_human at every sensitive step)
             ├─ search flow  → listing classified offline against fixtures
             └─ opt-out flow → evidence captured → transition committed
                  └─ Hash-chained ledger + PDF dossier (GET /api/ledger, /api/dossier)
```

Two verification layers sit outside the app:

- **`pnpm eval`** — offline evals: every broker flow runs end-to-end against
  sanitized local HTML fixtures. No network. This is the gate that must pass
  before any live code changes.
- **`pnpm drift`** — opt-in live canary: probes each broker's landing and
  opt-out URL, classifies drift (`healthy` / `selector_drifted` /
  `challenge_gated` / `unreachable`), writes a gitignored `drift-report.json`.
  It never fills, never submits, never loads a profile — and it is
  **never a CI gate**.

## Quickstart

Requires **Node 22** and **pnpm 9.14.2** (`corepack enable` picks the pinned
version from `package.json`).

```bash
pnpm install
pnpm --filter @ghostledger/runner exec playwright install --with-deps chromium

pnpm dev        # http://localhost:3000 — sign up on first run
                # (email + password; save the GL-XXXX recovery key it shows)
```

### Gates (all must be green before any PR)

```bash
pnpm typecheck   # tsc across packages
pnpm test        # 270 unit/integration tests (core, runner, evals, web)
pnpm eval        # 75 offline broker-flow evals against fixtures
pnpm e2e         # 46 Playwright e2e tests against a local mock broker
```

`pnpm drift` is deliberately separate: live network, opt-in, never part of
the gate above.

## Broker catalog (10)

| Broker | Opt-out type | Jurisdiction | Recheck |
|---|---|---|---|
| BeenVerified | `captcha_gated` | — | 30d |
| FastPeopleSearch | `web_form` | CCPA | 30d |
| Intelius | `email` | CCPA | 30d |
| MyLife | `captcha_gated` | CCPA | 30d |
| PeopleFinders | `web_form` | CCPA | 30d |
| PeopleLooker | `email` | CCPA | 30d |
| Spokeo | `email` | — | 30d |
| TruePeopleSearch | `web_form` | CCPA | 30d |
| US Search | `web_form` | CCPA | 30d |
| Whitepages | `web_form` | — | 30d |

`captcha_gated` means the flow stops and hands control to you — this project
never solves or bypasses a CAPTCHA.

## Documentation

- [`docs/PRD.md`](docs/PRD.md) — product requirements and scope
- [`docs/TRD.md`](docs/TRD.md) — technical design, schema, locked decisions
- [`docs/THREAT_MODEL.md`](docs/THREAT_MODEL.md) — what is protected, from whom
- [`AGENTS.md`](AGENTS.md) — enforced privacy/safety/accountability rules
- [`CONTRIBUTING.md`](CONTRIBUTING.md) — how to add a broker the honest way

## License & attribution

MIT — see [`LICENSE`](LICENSE).

All 10 broker specs in `brokers/` were **independently derived from
inspecting publicly accessible broker pages**; no third-party broker list,
spec, or selector set was copied. Fixture HTML under `fixtures/` is
sanitized — it contains only placeholder values (`you@example.com`,
555-01xx test numbers) and never real personal data.
