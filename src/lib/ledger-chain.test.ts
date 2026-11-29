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
  ].join('|');
  return sha256Hex(canonical);
}

/** Build a real hash-chained audit log of `count` entries. */
async function buildChain(count: number): Promise<AuditEntry[]> {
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
    const entry_hash = await fixtureHash(partial);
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

  it('PINS KNOWN GAP: mutating id alone is NOT detected (finding 0.4)', async () => {
    const entries = await buildChain(3);
    const mutated = entries.map((e) => ({ ...e, id: `swapped-${e.id}` }));
    const result = await verifyLedgerChain(mutated);
    // `id` is passed to computeEntryHash but omitted from the canonical pre-image, so the
    // chain still verifies. Do NOT "fix" this here: migrating the hash formula is a
    // versioned-migration task (see tasks/plan-stage1.md, verifyLedgerChain follow-up).
    assert.equal(
      result.valid,
      true,
      'expected the documented id gap to still verify — if this fails, the hash formula changed'
    );
    assert.equal(result.count, 3);
  });
});
