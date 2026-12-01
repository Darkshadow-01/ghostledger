import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import type { AuditEntry } from '../types/ghostledger';
import { sha256Hex } from './crypto';
import { verifyLedgerChain } from './account-vault';

const GENESIS = '0'.repeat(64);

/**
 * Independent re-statement of the canonical pre-image. Duplicating the formula is the
 * point: if account-vault.ts drifts, this fixture chain stops verifying and the suite
 * fails loudly instead of silently blessing a new format.
 */
async function fixtureHash(entry: Omit<AuditEntry, 'entry_hash'>): Promise<string> {
  const canonical = [
    entry.prev_hash,
    String(entry.seq),
    String(entry.timestamp),
    entry.action,
    entry.broker_id ?? '-',
    entry.from_state ?? '-',
    entry.to_state ?? '-',
    entry.summary,
    entry.id,
  ].join('|');
  return sha256Hex(canonical);
}

/** The pre-v6 pre-image: identical, but without `entry.id` (schema 5). */
async function fixtureHashV5(entry: Omit<AuditEntry, 'entry_hash'>): Promise<string> {
  const canonical = [
    entry.prev_hash,
    String(entry.seq),
    String(entry.timestamp),
    entry.action,
    entry.broker_id ?? '-',
    entry.from_state ?? '-',
    entry.to_state ?? '-',
    entry.summary,
  ].join('|');
  return sha256Hex(canonical);
}

/** Build a real hash-chained audit log of `count` entries. */
async function buildChain(
  count: number,
  hash: (entry: Omit<AuditEntry, 'entry_hash'>) => Promise<string> = fixtureHash
): Promise<AuditEntry[]> {
  const entries: AuditEntry[] = [];
  let prev = GENESIS;
  for (let i = 1; i <= count; i += 1) {
    const partial: Omit<AuditEntry, 'entry_hash'> = {
      seq: i,
      id: `entry-${i}-0000`,
      timestamp: 1_700_000_000_000 + i * 1000,
      action: i === 1 ? 'vault_created' : 'state_transition',
      broker_id: i === 1 ? null : 'broker-alpha',
      from_state: i === 1 ? null : 'submitted',
      to_state: i === 1 ? null : 'confirmed_removed',
      summary: i === 1 ? 'Vault created' : `Broker ${i} confirmed removed`,
      prev_hash: prev,
    };
    const entry_hash = await hash(partial);
    entries.push({ ...partial, entry_hash });
    prev = entry_hash;
  }
  return entries;
}

async function expectInvalid(entries: AuditEntry[], why: string): Promise<void> {
  const result = await verifyLedgerChain(entries);
  assert.equal(result.valid, false, `chain must be rejected: ${why}`);
  assert.equal(typeof result.reason, 'string');
  assert.ok(result.reason && result.reason.length > 0, 'a rejection must explain itself');
}

describe('verifyLedgerChain', () => {
  it('accepts a well-formed 3-entry chain', async () => {
    const entries = await buildChain(3);
    const result = await verifyLedgerChain(entries);
    assert.deepEqual(
      { valid: result.valid, count: result.count, broken_at_seq: result.broken_at_seq, reason: result.reason },
      { valid: true, count: 3, broken_at_seq: null, reason: null }
    );
  });

  it('accepts an empty ledger', async () => {
    const result = await verifyLedgerChain([]);
    assert.equal(result.valid, true);
    assert.equal(result.count, 0);
  });

  it('rejects a mutated summary', async () => {
    const entries = await buildChain(3);
    entries[1] = { ...entries[1], summary: 'nothing to see here' };
    await expectInvalid(entries, 'summary is part of the pre-image');
  });

  it('rejects a mutated timestamp', async () => {
    const entries = await buildChain(3);
    entries[1] = { ...entries[1], timestamp: entries[1].timestamp + 1 };
    await expectInvalid(entries, 'timestamp is part of the pre-image');
  });

  it('rejects a broken prev_hash link', async () => {
    const entries = await buildChain(3);
    entries[1] = { ...entries[1], prev_hash: 'f'.repeat(64) };
    await expectInvalid(entries, 'link broken before the digest check even runs');
  });

  it('rejects reordered rows', async () => {
    const entries = await buildChain(3);
    const swapped = [entries[1], entries[0], entries[2]];
    await expectInvalid(swapped, 'sequence numbers no longer ascend');
  });

  it('rejects a deleted middle row', async () => {
    const entries = await buildChain(4);
    const withoutMiddle = [entries[0], entries[2], entries[3]];
    await expectInvalid(withoutMiddle, 'seq gap left by the deletion');
  });

  it('rejects a seq gap (1, 2, 4)', async () => {
    const entries = await buildChain(4);
    const gapped = [entries[0], entries[1], entries[3]];
    await expectInvalid(gapped, 'seq 3 missing');
  });

  it('rejects a forged entry_hash', async () => {
    const entries = await buildChain(3);
    entries[2] = { ...entries[2], entry_hash: 'e'.repeat(64) };
    await expectInvalid(entries, 'digest no longer matches the pre-image');
  });

  it('rejects a mutated id (bound into the pre-image since schema v6)', async () => {
    const entries = await buildChain(3);
    const mutated = entries.map((e) => ({ ...e, id: `swapped-${e.id}` }));
    await expectInvalid(mutated, 'id is part of the v6 pre-image');
  });

  it('verifies a legacy (schema 5) chain under the old pre-image only', async () => {
    const legacy = await buildChain(3, fixtureHashV5);
    const asLegacy = await verifyLedgerChain(legacy, 5);
    assert.equal(
      asLegacy.valid,
      true,
      'a pre-migration chain must still verify during the migration window'
    );
    const asCurrent = await verifyLedgerChain(legacy);
    assert.equal(
      asCurrent.valid,
      false,
      'the legacy pre-image must not pass the v6 check — migration must re-stamp, not relabel'
    );
  });
});
