import { describe, it, expect, beforeEach, afterEach } from 'vitest';
import fs from 'node:fs';
import path from 'node:path';
import os from 'node:os';
import crypto from 'node:crypto';
import { Vault } from '../vault.js';
import { LocalAccountStore } from '../account.js';

/**
 * HARDENING-AUDIT.md P1-3 / P3-19: only account.json was written 0600, and
 * only at creation. The vault directory and vault.meta.json inherited the
 * process umask (0755 / 0644), so anything plaintext next to the encrypted
 * vault.db was readable by every other local account on the machine.
 */
describe('Vault file permissions (P1-3)', () => {
  let tempDir: string;

  beforeEach(() => {
    tempDir = path.join(os.tmpdir(), `ghostledger-perm-${crypto.randomBytes(8).toString('hex')}`);
    fs.mkdirSync(tempDir, { recursive: true });
  });

  afterEach(() => {
    fs.rmSync(tempDir, { recursive: true, force: true });
  });

  /** Group and other bits must all be off — owner read/write only. */
  const ownerOnly = (target: string): number => fs.statSync(target).mode & 0o077;

  it('creates the vault directory owner-only', () => {
    const vaultDir = path.join(tempDir, 'vault');
    new Vault({ vaultDir });
    expect(ownerOnly(vaultDir)).toBe(0);
  });

  it('creates vault.meta.json owner-only', async () => {
    const vaultDir = path.join(tempDir, 'vault');
    const vault = new Vault({ vaultDir });
    await vault.unlock('CorrectHorseBatteryStaple123!');
    vault.lock();
    expect(ownerOnly(path.join(vaultDir, 'vault.meta.json'))).toBe(0);
  });

  it('creates vault.db owner-only (P3-20)', async () => {
    const vaultDir = path.join(tempDir, 'vault');
    const vault = new Vault({ vaultDir });
    await vault.unlock('CorrectHorseBatteryStaple123!');
    vault.lock();
    expect(ownerOnly(path.join(vaultDir, 'vault.db'))).toBe(0);
  });

  it('repairs account.json to owner-only when it is rewritten', async () => {
    const store = new LocalAccountStore({ vaultDir: tempDir });
    await store.signUp('zebulon.quixote@example.com', 'CorrectHorseBatteryStaple123!');
    const accountPath = path.join(tempDir, 'account.json');
    // fs.writeFileSync's mode only applies on creation, so a file that is
    // already 0644 stays 0644 — the rewrite must chmod it back.
    fs.chmodSync(accountPath, 0o644);
    await store.changePassword('CorrectHorseBatteryStaple123!', 'NewPassphraseForTheVault456!');
    expect(ownerOnly(accountPath)).toBe(0);
  });
});
