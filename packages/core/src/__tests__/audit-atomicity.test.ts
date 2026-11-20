import { describe, it, expect, beforeEach, afterEach } from 'vitest';
import fs from 'node:fs';
import path from 'node:path';
import os from 'node:os';
import crypto from 'node:crypto';
import { Vault } from '../vault.js';

/**
 * Atomic persist + logAudit (review finding #2): a failed audit_log write
 * must throw loudly (zero PII) and roll the paired mutation back, so the
 * ledger and vault state can never diverge.
 *
 * The failure is simulated with a RAISE(ABORT) trigger on audit_log — a
 * real SQLite write error (disk full, corrupted page) without touching disk.
 */
describe('Atomic persist + logAudit', () => {
  let tempDir: string;
  let vault: Vault;
  const testPass = 'CorrectHorseBatteryStaple123!';

  // Profile PII that must NEVER appear in any thrown error message.
  const PII = {
    name_first: 'Sierra',
    name_last: 'Montgomery',
    email: 'sierra.montgomery@example.com',
  };

  beforeEach(async () => {
    tempDir = path.join(os.tmpdir(), `ghostledger-atomic-${crypto.randomBytes(8).toString('hex')}`);
    vault = new Vault({ vaultDir: tempDir });
    await vault.unlock(testPass);
  });

  afterEach(() => {
    vault.lock();
    if (fs.existsSync(tempDir)) {
      fs.rmSync(tempDir, { recursive: true, force: true });
    }
  });

  /** Simulates a real audit write failure (e.g. disk full) via RAISE(ABORT). */
  function failAuditWrites(v: Vault): void {
    const db = (v as unknown as { db: { exec: (sql: string) => void } }).db;
    db.exec(`
      CREATE TRIGGER fail_audit BEFORE INSERT ON audit_log
      BEGIN SELECT RAISE(ABORT, 'disk I/O error'); END;
    `);
  }

  function auditCount(v: Vault): number {
    return v.getAuditLog().length;
  }

  it('updateBrokerState (existing record) throws and rolls back the state change', () => {
    vault.saveProfile(PII); // vault contains PII — the error must not leak it
    vault.updateBrokerState('spokeo', 'found', 'initial scan');
    const before = vault.getBrokerRecord('spokeo')!;
    const auditsBefore = auditCount(vault);
    failAuditWrites(vault);

    let caught: Error | undefined;
    try {
      vault.updateBrokerState('spokeo', 'submitted', 'opt-out submitted');
    } catch (err) {
      caught = err as Error;
    }

    expect(caught, 'a failed audit write must throw, not be swallowed').toBeDefined();
    expect(caught!.message).toMatch(/Audit log write failed/);
    expect(caught!.message).toContain('state_transition');
    for (const value of Object.values(PII)) {
      expect(caught!.message).not.toContain(value);
    }
    // Rolled back: state and ledger both unchanged — they never diverge.
    expect(vault.getBrokerRecord('spokeo')!.state).toBe(before.state);
    expect(auditCount(vault)).toBe(auditsBefore);
    expect(vault.verifyLedgerChain().ok).toBe(true);
  });

  it('updateBrokerState (first record) throws and leaves no record behind', () => {
    failAuditWrites(vault);

    let caught: Error | undefined;
    try {
      vault.updateBrokerState('whitepages', 'found', 'initial scan');
    } catch (err) {
      caught = err as Error;
    }

    expect(caught, 'a failed audit write must throw, not be swallowed').toBeDefined();
    expect(caught!.message).toMatch(/Audit log write failed/);
    // Rolled back: no half-inserted record, no partial ledger row.
    expect(vault.getBrokerRecord('whitepages')).toBeNull();
    expect(auditCount(vault)).toBe(0);
    expect(vault.verifyLedgerChain().ok).toBe(true);
  });

  it('saveProfile throws and the profile write is rolled back', () => {
    vault.saveProfile({
      name_first: 'Original',
      name_last: 'Person',
      email: 'original@example.com',
    });
    failAuditWrites(vault);

    let caught: Error | undefined;
    try {
      vault.saveProfile(PII);
    } catch (err) {
      caught = err as Error;
    }

    expect(caught, 'a failed audit write must throw, not be swallowed').toBeDefined();
    expect(caught!.message).toMatch(/Audit log write failed/);
    for (const value of Object.values(PII)) {
      expect(caught!.message).not.toContain(value);
    }
    // Rolled back: the original profile is intact.
    const profile = vault.getProfile()!;
    expect(profile.name_first).toBe('Original');
    expect(profile.email).toBe('original@example.com');
  });

  it('commitRecheck throws and rolls back the fresh recheck deadline', () => {
    vault.updateBrokerState('spokeo', 'found', 'initial scan');
    const before = vault.getBrokerRecord('spokeo')!;
    const auditsBefore = auditCount(vault);
    failAuditWrites(vault);
    const due = Date.now() + 30 * 86_400_000;

    let caught: Error | undefined;
    try {
      vault.commitRecheck('spokeo', 'Recheck completed — no change', due);
    } catch (err) {
      caught = err as Error;
    }

    expect(caught, 'a failed audit write must throw, not be swallowed').toBeDefined();
    expect(caught!.message).toMatch(/Audit log write failed/);
    // Rolled back: deadline and ledger row both unchanged.
    expect(vault.getBrokerRecord('spokeo')!.recheck_due).toBe(before.recheck_due);
    expect(auditCount(vault)).toBe(auditsBefore);
    expect(vault.verifyLedgerChain().ok).toBe(true);
  });

  it('logAudit rethrows instead of silently dropping the row', () => {
    failAuditWrites(vault);
    expect(() => vault.logAudit('save_profile', undefined, 'Profile updated')).toThrow(
      /Audit log write failed/,
    );
  });
});
