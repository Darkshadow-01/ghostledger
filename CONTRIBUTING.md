# Contributing

Thanks for helping. This project exists to be *verifiable* — every rule
below is enforced by a gate or a test, not by good intentions.

## Setup

```bash
corepack enable                  # pnpm 9.14.2, pinned via packageManager
pnpm install
pnpm --filter @ghostledger/runner exec playwright install --with-deps chromium
```

Node 22 (see `.nvmrc`).

## Before any PR

All four gates must be green — locally first:

```bash
pnpm typecheck
pnpm test
pnpm eval
pnpm e2e
```

CI runs the identical sequence on every push and pull request. `pnpm drift`
is live-network and **never** a gate; run it only when you mean to.

## Adding a broker (the honest workflow)

The rule is: **inspect → sanitize → declare → prove offline.** Never write
selectors from memory, and never let real personal data enter the repo.

1. **Inspect the live page.** Use the tooling in `fixtures/inspect/` to save
   the broker's public landing and opt-out pages. No profile is ever
   submitted during inspection.
2. **Sanitize the HTML fixture.** Copy what you need into
   `fixtures/<id>/` and replace every personal value with a placeholder:
   names → `Example`, emails → `you@example.com`, phones →
   `+12065550199` (555-01xx is reserved for fiction), addresses → a
   documented fake. The pre-commit leak audit greps every tracked file for
   exactly this — real emails or E.164 numbers that aren't placeholders fail
   it, so don't rely on catching it in review.
3. **Declare the spec.** Write `brokers/<id>/spec.yaml` — it must pass
   `BrokerSpec.parse()` and `assertSafetyInvariants()`: every
   `pause_for_human` step needs a non-empty `instruction`, and specs contain
   only selectors, URLs and flow logic.
4. **Prove it offline.** Add/extend fixture evals until `pnpm eval` is green
   for the new broker — search flow, opt-out flow, pause gates, abort path.
   Offline fixture tests must pass *before* any live-network code exists.
5. **Never auto-submit.** The runner pauses before every submit and before
   every CAPTCHA; on detection it stops and hands over. This is not
   configurable.

## Rules that are not negotiable

Full text in [`AGENTS.md`](AGENTS.md); the short version:

- **Zero PII** in logs, filenames, error messages, fixtures, git history.
- **Audit rows only via `logAudit()`** — never raw SQL into `audit_log`.
- **State only via `transitionState()`** — never `UPDATE broker_records.state`.
- **`appClockNow()` for reads, `Date.now()` for writes.**
- **No new runtime dependency** without a written rationale in the PR.
- **No `any`, no `@ts-ignore`.** Strict TypeScript everywhere.

## Commits

Keep them atomic and honest: one concern per commit, message says what and
why. Do not bundle a gate-breaking change with its fix in a way that hides
which one caused it.
