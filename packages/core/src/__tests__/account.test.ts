import { describe, it, expect, beforeEach, afterEach } from 'vitest';
import fs from 'node:fs';
import path from 'node:path';
import os from 'node:os';
import crypto from 'node:crypto';
import {
  LocalAccountStore,
  AccountAuthError,
  AccountConfirmationError,
  AccountExistsError,
  AccountValidationError,
} from '../account.js';

/**
 * On-device account store (email + password + one-time recovery key wrapping
 * the vault master key) — Slice 2 failing-first (plan §5): written before the
 * implementation, red until account.ts lands in Task 12.
 *
 * Zero PII: the fixture email is synthetic (AGENTS.md test rule).
 */
describe('Local account store (Argon2id-wrapped master key)', () => {
  let tempDir: string;
  let store: LocalAccountStore;
  const email = 'zebulon.quixote@example.com';
  const password = 'CorrectHorseBatteryStaple123!';
  const newPass = 'NewPassphraseForTheVault456!';
  const wrongPass = 'TotallyWrongPassphrase999';

  beforeEach(() => {
    tempDir = path.join(os.tmpdir(), `ghostledger-account-test-${crypto.randomBytes(8).toString('hex')}`);
    fs.mkdirSync(tempDir, { recursive: true });
    store = new LocalAccountStore({ vaultDir: tempDir });
  });

  afterEach(() => {
    if (fs.existsSync(tempDir)) {
      fs.rmSync(tempDir, { recursive: true, force: true });
    }
  });

  const accountFile = () => path.join(tempDir, 'account.json');

  /** Simulates an existing encrypted vault (db + meta) with no account yet. */
  function seedVaultFiles(): void {
    fs.writeFileSync(path.join(tempDir, 'vault.db'), 'sqlite-bytes');
    fs.writeFileSync(path.join(tempDir, 'vault.meta.json'), '{}');
  }

  const catchError = async (fn: () => unknown): Promise<unknown> => {
    try {
      await fn();
      return null;
    } catch (err: unknown) {
      return err;
    }
  };

  it('signUp wraps a fresh master key and never stores the plaintext password', async () => {
    const { recoveryKey } = await store.signUp(email, password);
    expect(store.exists()).toBe(true);
    expect(recoveryKey).toMatch(/^GL-([A-Z0-9]{4}-){4}[A-Z0-9]{4}$/);
    expect(fs.readFileSync(accountFile(), 'utf-8')).not.toContain(password);
    expect(await store.signIn(email, password)).toMatch(/^[0-9a-f]{64}$/);
  });

  it('signUp validates input before writing anything', async () => {
    expect(await catchError(() => store.signUp('not-an-email', password))).toBeInstanceOf(AccountValidationError);
    expect(await catchError(() => store.signUp(email, 'short12'))).toBeInstanceOf(AccountValidationError);
    expect(fs.existsSync(accountFile())).toBe(false);
  });

  it('signUp refuses to clobber an existing account', async () => {
    await store.signUp(email, password);
    expect(await catchError(() => store.signUp(email, newPass))).toBeInstanceOf(AccountExistsError);
    // The first account is untouched: old credentials still work, new ones do not.
    expect(await store.signIn(email, password)).toMatch(/^[0-9a-f]{64}$/);
    expect(await catchError(() => store.signIn(email, newPass))).toBeInstanceOf(AccountAuthError);
  });

  it('signUp refuses to write over an unconverted vault', async () => {
    seedVaultFiles();
    expect(await catchError(() => store.signUp(email, password))).toBeInstanceOf(AccountValidationError);
    expect(fs.existsSync(accountFile())).toBe(false);
    expect(fs.existsSync(path.join(tempDir, 'vault.db'))).toBe(true);
  });

  it('verifyPassword returns the master key and rejects a wrong password', async () => {
    await store.signUp(email, password);
    expect(await store.verifyPassword(password)).toMatch(/^[0-9a-f]{64}$/);
    expect(store.getEmail()).toBe(email);
    expect(await catchError(() => store.verifyPassword(wrongPass))).toBeInstanceOf(AccountAuthError);
    expect((await catchError(() => store.verifyPassword(wrongPass)) as Error).message).toBe(
      'Invalid email or password.',
    );
  });

  it('signIn returns the identical master key across lock cycles', async () => {
    await store.signUp(email, password);
    const first = await store.signIn(email, password);
    const second = await store.signIn(email, password);
    expect(second).toBe(first);
  });

  it('signIn fails with an identical error shape for unknown email and wrong password', async () => {
    await store.signUp(email, password);
    const started = Date.now();
    const unknownErr = await catchError(() => store.signIn('nobody@example.com', password));
    const elapsed = Date.now() - started;
    const wrongErr = await catchError(() => store.signIn(email, wrongPass));
    expect(unknownErr).toBeInstanceOf(AccountAuthError);
    expect(wrongErr).toBeInstanceOf(AccountAuthError);
    expect((unknownErr as Error).message).toBe((wrongErr as Error).message);
    // Unknown email still pays for a full Argon2id derivation — no timing oracle.
    expect(elapsed).toBeGreaterThanOrEqual(20);
  });

  it('signIn fails with the same error when no account exists at all', async () => {
    const noAccountErr = await catchError(() => store.signIn(email, password));
    await store.signUp(email, password);
    const wrongErr = await catchError(() => store.signIn(email, wrongPass));
    expect(noAccountErr).toBeInstanceOf(AccountAuthError);
    expect((noAccountErr as Error).message).toBe((wrongErr as Error).message);
  });

  it('changePassword re-wraps the master key so existing vault data stays readable', async () => {
    await store.signUp(email, password);
    const before = await store.signIn(email, password);
    await store.changePassword(password, newPass);
    expect(await store.signIn(email, newPass)).toBe(before);
    expect(await catchError(() => store.signIn(email, password))).toBeInstanceOf(AccountAuthError);
  });

  it('changePassword rejects a wrong current password and changes nothing', async () => {
    await store.signUp(email, password);
    const before = await store.signIn(email, password);
    expect(await catchError(() => store.changePassword(wrongPass, newPass))).toBeInstanceOf(AccountAuthError);
    expect(await store.signIn(email, password)).toBe(before);
  });

  it('recovery key use is one-time: it unlocks, resets the password and rotates', async () => {
    const { recoveryKey: oldKey } = await store.signUp(email, password);
    const before = await store.signIn(email, password);
    const { masterKey, recoveryKey } = await store.recover(email, oldKey, newPass);
    expect(masterKey).toBe(before);
    expect(await store.signIn(email, newPass)).toBe(before);
    expect(recoveryKey).not.toBe(oldKey);
    // Old key is consumed; wrong email and old key give the identical error shape.
    const oldKeyErr = await catchError(() => store.recover(email, oldKey, 'AnotherNewPassphrase1'));
    const wrongEmailErr = await catchError(() =>
      store.recover('nobody@example.com', recoveryKey, 'AnotherNewPassphrase1'),
    );
    expect(oldKeyErr).toBeInstanceOf(AccountAuthError);
    expect(wrongEmailErr).toBeInstanceOf(AccountAuthError);
    expect((oldKeyErr as Error).message).toBe((wrongEmailErr as Error).message);
  });

  it('rotateRecoveryKey invalidates the old key and keeps the password working', async () => {
    const { recoveryKey: oldKey } = await store.signUp(email, password);
    const before = await store.signIn(email, password);
    const fresh = await store.rotateRecoveryKey(password);
    expect(fresh).not.toBe(oldKey);
    expect(await catchError(() => store.recover(email, oldKey, newPass))).toBeInstanceOf(AccountAuthError);
    expect(await catchError(() => store.rotateRecoveryKey(wrongPass))).toBeInstanceOf(AccountAuthError);
    expect(await store.signIn(email, password)).toBe(before);
    // The fresh key still recovers and unwraps the same master key.
    expect((await store.recover(email, fresh, newPass)).masterKey).toBe(before);
  });

  it('deleteAccount requires the exact typed confirmation and touches nothing otherwise', async () => {
    await store.signUp(email, password);
    seedVaultFiles();
    for (const attempt of ['delete', 'DELETE ', '']) {
      expect(await catchError(() => store.deleteAccount(attempt, password))).toBeInstanceOf(AccountConfirmationError);
    }
    expect(fs.existsSync(accountFile())).toBe(true);
    expect(fs.existsSync(path.join(tempDir, 'vault.db'))).toBe(true);
  });

  it('deleteAccount also requires the current password, not just the typed DELETE', async () => {
    await store.signUp(email, password);
    seedVaultFiles();

    await expect(store.deleteAccount('DELETE', wrongPass)).rejects.toBeInstanceOf(AccountAuthError);
    expect(fs.existsSync(accountFile())).toBe(true);
    expect(fs.existsSync(path.join(tempDir, 'vault.db'))).toBe(true);

    await store.deleteAccount('DELETE', password);
    expect(store.exists()).toBe(false);
    expect(fs.existsSync(accountFile())).toBe(false);
    expect(fs.existsSync(path.join(tempDir, 'vault.db'))).toBe(false);
  });

  it('deleteAccount removes the account and the vault on exact match', async () => {
    await store.signUp(email, password);
    seedVaultFiles();
    await store.deleteAccount('DELETE', password);
    expect(store.exists()).toBe(false);
    expect(fs.existsSync(accountFile())).toBe(false);
    expect(fs.existsSync(path.join(tempDir, 'vault.db'))).toBe(false);
  });
});
