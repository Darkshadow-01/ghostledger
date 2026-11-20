import { describe, it, expect, beforeEach, afterEach } from 'vitest';
import fs from 'node:fs';
import path from 'node:path';
import os from 'node:os';
import crypto from 'node:crypto';
import { Vault } from '@ghostledger/core';
import { commitWithEvidence } from './transitions';

/**
 * commitUnchanged (zero-target recheck) must be atomic with the ledger
 * (review finding #2): when the audit_log write fails, the fresh recheck
 * deadline must roll back too — state and ledger never diverge.
 */
describe('commitUnchanged audit atomicity', () => {
  let tempDir: string;
  let vault: Vault;
  const testPass = 'CorrectHorseBatteryStaple123!';

  beforeEach(async () => {
    tempDir = path.join(
      os.tmpdir(),
      `ghostledger-web-commit-${crypto.randomBytes(6).toString('hex')}`,
    );
    vault = new Vault({ vaultDir: tempDir });
    await vault.unlock(testPass);
    // Existing record with a recheck history row (commitUnchanged requires one).
    vault.updateBrokerState('spokeo', 'found', 'initial scan');
  });

  afterEach(() => {
    vault.lock();
    if (fs.existsSync(tempDir)) {
      fs.rmSync(tempDir, { recursive: true, force: true });
    }
  });

  it('throws loudly and rolls back recheck_due when the audit write fails', () => {
    const db = (vault as unknown as { db: { exec: (sql: string) => void } }).db;
    db.exec(`
      CREATE TRIGGER fail_audit BEFORE INSERT ON audit_log
      BEGIN SELECT RAISE(ABORT, 'disk I/O error'); END;
    `);
    const before = vault.getBrokerRecord('spokeo')!;
    const auditsBefore = vault.getAuditLog().length;
    const due = Date.now() + 30 * 86_400_000;

    let caught: Error | undefined;
    try {
      commitWithEvidence(vault, 'spokeo', [], [], 'recheck', 'Recheck completed — no change', due);
    } catch (err) {
      caught = err as Error;
    }

    expect(caught, 'a failed audit write must throw, not be swallowed').toBeDefined();
    expect(caught!.message).toMatch(/Audit log write failed/);
    // Rolled back: deadline and ledger both unchanged.
    expect(vault.getBrokerRecord('spokeo')!.recheck_due).toBe(before.recheck_due);
    expect(vault.getAuditLog().length).toBe(auditsBefore);
    expect(vault.verifyLedgerChain().ok).toBe(true);
  });

  it('records the recheck note and fresh deadline when the ledger is healthy', () => {
    const due = Date.now() + 30 * 86_400_000;
    const outcome = commitWithEvidence(
      vault,
      'spokeo',
      [],
      [],
      'recheck',
      'Recheck completed — no change',
      due,
    );

    expect(outcome).toEqual({ ok: true, state: 'found' });
    expect(vault.getBrokerRecord('spokeo')!.recheck_due).toBe(due);
    expect(vault.getAuditLog().some((e) => e.action === 'recheck')).toBe(true);
    expect(vault.verifyLedgerChain().ok).toBe(true);
  });
});
