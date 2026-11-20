import { describe, it, expect, beforeEach, afterEach } from 'vitest';
import fs from 'node:fs';
import path from 'node:path';
import os from 'node:os';
import crypto from 'node:crypto';
import { Vault, VaultAuthError, VaultLockedError } from '../vault.js';
import { MissingConfirmationEvidenceError } from '../state-machine.js';

/** Minimal shape for backdating/NULLing evidence rows (simulates legacy data). */
interface TestDb {
  prepare: (sql: string) => { run: (...params: unknown[]) => unknown };
}

describe('Encrypted SQLite Vault (SQLCipher + Argon2id)', () => {
  let tempDir: string;
  let vault: Vault;
  const testPass = 'CorrectHorseBatteryStaple123!';

  beforeEach(() => {
    tempDir = path.join(os.tmpdir(), `ghostledger-vault-test-${crypto.randomBytes(8).toString('hex')}`);
    vault = new Vault({ vaultDir: tempDir });
  });

  /** Writes a PII-free evidence file ({uuid}-{kind}.png) under the vault's screenshots dir. */
  function writeScreenshot(fileName: string, content = 'fake-png-bytes'): string {
    const dir = path.join(tempDir, 'screenshots');
    fs.mkdirSync(dir, { recursive: true });
    const full = path.join(dir, fileName);
    fs.writeFileSync(full, content);
    return full;
  }

  afterEach(() => {
    if (vault) {
      vault.lock();
    }
    if (fs.existsSync(tempDir)) {
      fs.rmSync(tempDir, { recursive: true, force: true });
    }
  });

  it('initializes and unlocks a new vault with passphrase', async () => {
    expect(vault.isLocked()).toBe(true);
    await vault.unlock(testPass);
    expect(vault.isLocked()).toBe(false);
    expect(vault.exists()).toBe(true);
    // New vaults are born at schema v4 (hash-chained audit ledger present)
    const meta = JSON.parse(fs.readFileSync(path.join(tempDir, 'vault.meta.json'), 'utf-8')) as { version: number };
    expect(meta.version).toBe(4);
  });

  it('migrates a v1 profile table (no email column) and fails loudly on read', async () => {
    await vault.unlock(testPass);
    vault.saveProfile({ name_first: 'Jane', name_last: 'Doe', email: 'jane@example.com' });
    const db = (vault as unknown as { db: { exec: (sql: string) => void } }).db;
    // Simulate a v1 vault: drop the email column SQLite-legal way (rebuild table)
    db.exec(`
      CREATE TABLE profile_v1 AS
        SELECT id, name_first, name_last, name_middle, dob_year, dob_month, dob_day, created_at, updated_at
        FROM profile;
      DROP TABLE profile;
      ALTER TABLE profile_v1 RENAME TO profile;
    `);
    vault.lock();

    const reopened = new Vault({ vaultDir: tempDir });
    await reopened.unlock(testPass); // migrateSchema() re-adds email as NULL
    // Legacy row has no email → Zod must reject loudly, never default silently
    expect(() => reopened.getProfile()).toThrow(/email/i);
    reopened.lock();
  });

  it('fails with wrong passphrase when reopening existing vault', async () => {
    await vault.unlock(testPass);
    vault.saveProfile({
      name_first: 'Jane',
      name_last: 'Doe',
      email: 'jane.doe@example.com',
    });
    vault.lock();

    expect(vault.isLocked()).toBe(true);

    const reVault = new Vault({ vaultDir: tempDir });
    await expect(reVault.unlock('WrongPasswordHere123!')).rejects.toThrow(VaultAuthError);

    // Unlocking with correct passphrase works
    await reVault.unlock(testPass);
    const profile = reVault.getProfile();
    expect(profile?.name_first).toBe('Jane');
    expect(profile?.name_last).toBe('Doe');
    expect(profile?.email).toBe('jane.doe@example.com');
  });

  it('enforces encrypted profile, address, and phone CRUD', async () => {
    await vault.unlock(testPass);

    vault.saveProfile({
      name_first: 'John',
      name_last: 'Public',
      email: 'john.public@example.com',
      dob_year: 1985,
      dob_month: 4,
      dob_day: 12,
    });

    const prof = vault.getProfile();
    expect(prof?.name_first).toBe('John');
    expect(prof?.email).toBe('john.public@example.com');
    expect(prof?.dob_year).toBe(1985);

    const addrId = crypto.randomUUID();
    vault.addAddress({
      id: addrId,
      city: 'Seattle',
      state: 'WA',
      zip: '98101',
      is_current: true,
    });

    const addrs = vault.getAddresses();
    expect(addrs.length).toBe(1);
    expect(addrs[0]?.city).toBe('Seattle');

    const phoneId = crypto.randomUUID();
    vault.addPhone({
      id: phoneId,
      number: '+12065550199',
      label: 'mobile',
    });

    const phones = vault.getPhones();
    expect(phones.length).toBe(1);
    expect(phones[0]?.number).toBe('+12065550199');
  });

  it('manages broker records and evidence tracking', async () => {
    await vault.unlock(testPass);

    const rec1 = vault.updateBrokerState('spokeo', 'found', 'Found listing on initial scan');
    expect(rec1.state).toBe('found');
    expect(rec1.found_at).toBeDefined();

    const shotPath = writeScreenshot(`${rec1.id}-before_scan.png`, 'before-scan-bytes');
    const ev = vault.addEvidence(rec1.id, 'before_scan', shotPath);
    expect(ev.file_path).toBe(shotPath);
    expect(ev.sha256).toBe(crypto.createHash('sha256').update('before-scan-bytes').digest('hex'));

    const evidenceList = vault.getEvidenceForRecord(rec1.id);
    expect(evidenceList.length).toBe(1);
    expect(evidenceList[0]?.sha256).toBe(ev.sha256);

    const rec2 = vault.updateBrokerState('spokeo', 'submitted', 'Form submitted with human confirmation');
    expect(rec2.state).toBe('submitted');

    const audit = vault.getAuditLog();
    expect(audit.length).toBeGreaterThan(0);
  });

  it('resetRecheckClock moves only the recheck deadline — never state', async () => {
    await vault.unlock(testPass);
    const rec = vault.updateBrokerState('spokeo', 'found');
    expect(rec.recheck_due).toBeUndefined();

    vault.resetRecheckClock('spokeo', 1_800_000_000_000);

    const after = vault.getBrokerRecord('spokeo');
    expect(after?.recheck_due).toBe(1_800_000_000_000);
    expect(after?.state).toBe('found');
    expect(after?.found_at).toBe(rec.found_at);
  });

  it('resetRecheckClock on an unknown broker is a no-op (no throw)', async () => {
    await vault.unlock(testPass);
    expect(() => vault.resetRecheckClock('no-such-broker', 1_800_000_000_000)).not.toThrow();
  });

  it('rejects addEvidence when the screenshot file is missing on disk', async () => {
    await vault.unlock(testPass);
    const rec = vault.updateBrokerState('spokeo', 'found');
    const ghostPath = path.join(tempDir, 'screenshots', `${rec.id}-before_scan.png`);
    expect(() => vault.addEvidence(rec.id, 'before_scan', ghostPath)).toThrow(
      /screenshot file not found/i,
    );
  });

  // ─── Confirmation-evidence gate at the vault layer ─────────────────────────

  it('rejects confirmed_removed when no after_submit evidence exists', async () => {
    await vault.unlock(testPass);
    vault.updateBrokerState('spokeo', 'found');
    vault.updateBrokerState('spokeo', 'submitted');

    expect(() => vault.updateBrokerState('spokeo', 'confirmed_removed')).toThrow(
      MissingConfirmationEvidenceError,
    );
    expect(vault.getBrokerRecord('spokeo')?.state).toBe('submitted');
    expect(vault.getBrokerRecord('spokeo')?.confirmed_at).toBeUndefined();
  });

  it('accepts confirmed_removed when valid after_submit evidence exists', async () => {
    await vault.unlock(testPass);
    vault.updateBrokerState('spokeo', 'found');
    const submitted = vault.updateBrokerState('spokeo', 'submitted');

    const shotPath = writeScreenshot(`${submitted.id}-after_submit.png`, 'after-submit-bytes');
    vault.addEvidence(submitted.id, 'after_submit', shotPath);

    const confirmed = vault.updateBrokerState('spokeo', 'confirmed_removed');
    expect(confirmed.state).toBe('confirmed_removed');
    expect(confirmed.confirmed_at).toBeDefined();
  });

  it('rejects confirmed_removed when the after_submit file was tampered with', async () => {
    await vault.unlock(testPass);
    vault.updateBrokerState('spokeo', 'found');
    const submitted = vault.updateBrokerState('spokeo', 'submitted');

    const shotPath = writeScreenshot(`${submitted.id}-after_submit.png`, 'original-bytes');
    vault.addEvidence(submitted.id, 'after_submit', shotPath);
    // Flip the file AFTER it was hashed — re-hash at gate time must catch it.
    fs.writeFileSync(shotPath, 'tampered-bytes!!');

    expect(() => vault.updateBrokerState('spokeo', 'confirmed_removed')).toThrow(
      MissingConfirmationEvidenceError,
    );
    expect(vault.getBrokerRecord('spokeo')?.state).toBe('submitted');
  });

  it('rejects confirmed_removed when the screenshot predates the submission', async () => {
    await vault.unlock(testPass);
    vault.updateBrokerState('spokeo', 'found');
    const submitted = vault.updateBrokerState('spokeo', 'submitted');

    const shotPath = writeScreenshot(`${submitted.id}-after_submit.png`, 'stale-bytes');
    const ev = vault.addEvidence(submitted.id, 'after_submit', shotPath);
    // Backdate taken_at to before submitted_at (simulates pre-submission capture).
    const db = (vault as unknown as { db: TestDb }).db;
    db.prepare('UPDATE evidence SET taken_at = ? WHERE id = ?').run(
      submitted.submitted_at! - 60_000,
      ev.id,
    );

    expect(() => vault.updateBrokerState('spokeo', 'confirmed_removed')).toThrow(
      MissingConfirmationEvidenceError,
    );
    expect(vault.getBrokerRecord('spokeo')?.state).toBe('submitted');
  });

  it('never trusts legacy evidence rows with a null sha256', async () => {
    await vault.unlock(testPass);
    vault.updateBrokerState('spokeo', 'found');
    const submitted = vault.updateBrokerState('spokeo', 'submitted');

    // Legacy v2 row: file referenced but hash unknown — must never prove removal.
    const shotPath = writeScreenshot(`${submitted.id}-after_submit.png`, 'legacy-bytes');
    const ev = vault.addEvidence(submitted.id, 'after_submit', shotPath);
    const db = (vault as unknown as { db: TestDb }).db;
    db.prepare('UPDATE evidence SET sha256 = NULL WHERE id = ?').run(ev.id);

    expect(() => vault.updateBrokerState('spokeo', 'confirmed_removed')).toThrow(
      MissingConfirmationEvidenceError,
    );
    expect(vault.getBrokerRecord('spokeo')?.state).toBe('submitted');
  });

  it('throws VaultLockedError when accessing methods while locked', () => {
    expect(() => vault.getProfile()).toThrow(VaultLockedError);
    expect(() => vault.getBrokerRecords()).toThrow(VaultLockedError);
  });

  // ─── Passphrase-verified wipe ─────────────────────────────────────────────

  async function seedVaultForWipe(): Promise<string> {
    await vault.unlock(testPass);
    vault.saveProfile({ name_first: 'Jane', name_last: 'Doe', email: 'jane@example.com' });
    const shotsDir = path.join(tempDir, 'screenshots');
    fs.mkdirSync(shotsDir, { recursive: true });
    const shot = path.join(shotsDir, `${crypto.randomUUID()}-before_scan.png`);
    fs.writeFileSync(shot, 'evidence-bytes');
    return shot;
  }

  /** Artifacts guaranteed to exist while a vault is open (journal mode: no -shm/-wal). */
  function wipeArtifacts(): string[] {
    return ['vault.db', 'vault.meta.json'];
  }

  it('wipe with the wrong passphrase deletes nothing and surfaces VaultAuthError', async () => {
    const shot = await seedVaultForWipe();

    await expect(vault.wipe('WrongPasswordHere123!')).rejects.toThrow(VaultAuthError);

    for (const f of wipeArtifacts()) {
      expect(fs.existsSync(path.join(tempDir, f))).toBe(true);
    }
    expect(fs.existsSync(shot)).toBe(true);

    // Data is fully intact and still unlockable with the real passphrase.
    vault.lock();
    await vault.unlock(testPass);
    expect(vault.getProfile()?.name_first).toBe('Jane');
  });

  it('wipe with the correct passphrase removes db, meta, sidecars, and screenshots', async () => {
    const shot = await seedVaultForWipe();
    expect(fs.existsSync(shot)).toBe(true);

    await vault.wipe(testPass);

    for (const f of wipeArtifacts()) {
      expect(fs.existsSync(path.join(tempDir, f))).toBe(false);
    }
    expect(fs.existsSync(path.join(tempDir, 'screenshots'))).toBe(false);
    expect(vault.isLocked()).toBe(true);
    expect(vault.exists()).toBe(false);

    // The vault directory holds no leftover files at all.
    expect(fs.readdirSync(tempDir)).toEqual([]);
  });

  it('wipe rejects a passphrase when the vault is already locked', async () => {
    const shot = await seedVaultForWipe();
    vault.lock();

    await expect(vault.wipe('WrongPasswordHere123!')).rejects.toThrow(VaultAuthError);
    expect(fs.existsSync(path.join(tempDir, 'vault.db'))).toBe(true);
    expect(fs.existsSync(shot)).toBe(true);

    await expect(vault.wipe(testPass)).resolves.toBeUndefined();
    expect(fs.readdirSync(tempDir)).toEqual([]);
  });
});
