# Follow-up: `verifyLedgerChain` does not bind the entry `id` (finding 0.4)

**Status:** accepted for Stage 1, pinned by test. **Do not "fix" inside Stage 1** — changing the
hash pre-image invalidates every existing vault's chain, so it needs a versioned migration, not a
code edit.

## The gap

`src/lib/account-vault.ts` `computeEntryHash` receives `entry.id` but omits it from the canonical
string:

```
prev_hash|seq|timestamp|action|broker_id|from_state|to_state|summary
```

Consequently `verifyLedgerChain` accepts a ledger whose entries have had their `id` fields rewritten
(see `src/lib/ledger-chain.test.ts` → "PINS KNOWN GAP: mutating id alone is NOT detected"). Every
other field is bound: summary, timestamp, action, broker_id, states, seq, prev_hash, entry_hash.

**Impact:** an attacker with write access to the encrypted `vault.audit_log` (i.e. the client after
unlocking) can relabel entries without breaking verification. They cannot forge, reorder, delete or
edit entries — those are all caught. The chain's guarantees are integrity and ordering, and both
hold; the `id` is currently only a label.

## Required migration design (next stage)

1. Add a hash-format version marker to the vault envelope (or to each entry) so old and new chains
   are distinguishable.
2. New pre-image includes `entry.id`: `prev_hash|seq|id|timestamp|action|broker_id|from_state|to_state|summary`.
3. On first verification of a legacy (unversioned) ledger, verify with the old pre-image, then
   re-stamp the whole chain to the new format inside one client-side migration, preserving
   `entry_hash` history as `legacy_entry_hash` if audit continuity matters.
4. Flip the pinned test from "expect valid:true" to a rejection, and add a legacy-chain fixture that
   must still verify during the migration window.
5. Ship a `graphify`-style fixture: a vault exported before the migration must verify after it.
