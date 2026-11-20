import { describe, it, expect, beforeEach, afterEach } from 'vitest';
import fs from 'node:fs';
import path from 'node:path';
import os from 'node:os';
import crypto from 'node:crypto';
import { Vault } from '../vault.js';
import { verifyLedgerChain, GENESIS_HASH, computeEntryHash } from '../ledger.js';

/**
 * Hash-chained audit ledger: every audit row carries prev_hash/entry_hash,
 * chained by insertion order (rowid), genesis = '0' x 64. Tampering with any
 * entry's payload breaks verification at that entry.
 */
describe('Hash-chained audit ledger', () => {
  let tempDir: string;
  let vault: Vault;
  const testPass = 'CorrectHorseBatteryStaple123!';

  beforeEach(async () => {
    tempDir = path.join(os.tmpdir(), `ghostledger-ledger-test-${crypto.randomBytes(8).toString('hex')}`);
    vault = new Vault({ vaultDir: tempDir });
    await vault.unlock(testPass);
  });

  afterEach(() => {
    vault.lock();
    if (fs.existsSync(tempDir)) {
      fs.rmSync(tempDir, { recursive: true, force: true });
    }
  });

  it('chains audit entries from genesis and verifies', () => {
    vault.logAudit('save_profile', undefined, 'first');
    vault.logAudit('state_transition', 'spokeo', 'second');
    vault.logAudit('state_transition', 'spokeo', 'third');

    const result = vault.verifyLedgerChain();
    expect(result.ok).toBe(true);
    expect(result.entries).toHaveLength(3);
    expect(result.entries[0]?.prev_hash).toBe(GENESIS_HASH);
    expect(result.entries[1]?.prev_hash).toBe(result.entries[0]?.entry_hash);
    expect(result.entries[2]?.prev_hash).toBe(result.entries[1]?.entry_hash);
    expect(result.tipHash).toBe(result.entries[2]?.entry_hash);
    // Stored hash matches a fresh recomputation from the payload.
    expect(result.entries[0]?.entry_hash).toBe(computeEntryHash(GENESIS_HASH, result.entries[0]!));
  });

  it('detects a tampered payload and reports the first broken id', () => {
    vault.logAudit('save_profile', undefined, 'first');
    vault.logAudit('state_transition', 'spokeo', 'second');
    vault.logAudit('state_transition', 'spokeo', 'third');

    const { entries } = vault.verifyLedgerChain();
    const tampered = entries.map((e, i) => (i === 1 ? { ...e, details: 'forged details' } : e));
    const result = verifyLedgerChain(tampered);
    expect(result.ok).toBe(false);
    expect(result.firstBrokenId).toBe(tampered[1]?.id);
  });

  it('rejects a chain whose prev_hash does not link to the previous entry', () => {
    vault.logAudit('save_profile', undefined, 'first');
    vault.logAudit('state_transition', 'spokeo', 'second');

    const { entries } = vault.verifyLedgerChain();
    const relinked = entries.map((e, i) => (i === 1 ? { ...e, prev_hash: GENESIS_HASH } : e));
    const result = verifyLedgerChain(relinked);
    expect(result.ok).toBe(false);
    expect(result.firstBrokenId).toBe(relinked[1]?.id);
  });

  it('backfills hashes for legacy rows after a v3 -> v4 schema migration', async () => {
    vault.logAudit('save_profile', undefined, 'first');
    vault.logAudit('state_transition', 'spokeo', 'second');
    expect(vault.verifyLedgerChain().ok).toBe(true);

    // Simulate a pre-Phase-C vault: drop the hash columns.
    const db = (vault as unknown as { db: { exec: (sql: string) => void } }).db;
    db.exec('ALTER TABLE audit_log DROP COLUMN prev_hash');
    db.exec('ALTER TABLE audit_log DROP COLUMN entry_hash');
    vault.lock();

    const reopened = new Vault({ vaultDir: tempDir });
    await reopened.unlock(testPass); // migrateSchema() restores columns + backfills
    const result = reopened.verifyLedgerChain();
    expect(result.ok).toBe(true);
    expect(result.entries).toHaveLength(2);
    expect(result.entries.every((e) => e.prev_hash !== null && e.entry_hash !== null)).toBe(true);
    reopened.lock();
  });
});
