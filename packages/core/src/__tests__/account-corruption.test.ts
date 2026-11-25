import { describe, it, expect, beforeEach, afterEach } from 'vitest';
import fs from 'node:fs';
import path from 'node:path';
import os from 'node:os';
import crypto from 'node:crypto';
import {
  LocalAccountStore,
  AccountAuthError,
  AccountCorruptedError,
  AccountExistsError,
} from '../account.js';

/**
 * HARDENING-AUDIT.md P1-5: readAccount() returned null on ANY parse/shape
 * error, so a truncated or garbage account.json was silently treated as
 * "no account". Sign-in, recovery, unlock and wipe all then failed with
 * AccountAuthError, setup refused, and the only delete path sat behind the
 * unlock the user could never pass — a permanent dead end where the only
 * escape was `rm -rf ~/.ghostledger` by hand.
 *
 * Zero PII: synthetic fixtures only (AGENTS.md test rule).
 */
describe('Corrupted account.json recovery (P1-5)', () => {
  let tempDir: string;
  let store: LocalAccountStore;
  const email = 'zebulon.quixote@example.com';
  const password = 'CorrectHorseBatteryStaple123!';
  const recoveryKey = 'GL-AAAA-BBBB-CCCC-DDDD-EEEE';

  beforeEach(() => {
    tempDir = path.join(
      os.tmpdir(),
      `ghostledger-corrupt-test-${crypto.randomBytes(8).toString('hex')}`,
    );
    fs.mkdirSync(tempDir, { recursive: true });
    store = new LocalAccountStore({ vaultDir: tempDir });
  });

  afterEach(() => {
    fs.rmSync(tempDir, { recursive: true, force: true });
  });

  const accountPath = (): string => path.join(tempDir, 'account.json');

  /** Power-loss truncation: valid prefix, no closing brace. */
  const corruptToTruncated = (): void => {
    const raw = fs.readFileSync(accountPath(), 'utf-8');
    fs.writeFileSync(accountPath(), raw.slice(0, Math.floor(raw.length / 2)));
  };

  it('signIn reports a damaged file as AccountCorruptedError, not AccountAuthError', async () => {
    await store.signUp(email, password);
    corruptToTruncated();
    await expect(store.signIn(email, password)).rejects.toBeInstanceOf(AccountCorruptedError);
    await expect(store.signIn(email, password)).rejects.not.toBeInstanceOf(AccountAuthError);
    await expect(store.signIn(email, password)).rejects.toThrow(/damaged/i);
  });

  it('verifyPassword (unlock modal) reports AccountCorruptedError', async () => {
    await store.signUp(email, password);
    fs.writeFileSync(accountPath(), 'not json at all');
    await expect(store.verifyPassword(password)).rejects.toBeInstanceOf(AccountCorruptedError);
    await expect(store.verifyPassword(password)).rejects.toThrow(/damaged/i);
  });

  it('recover reports AccountCorruptedError instead of a generic auth failure', async () => {
    await store.signUp(email, password);
    fs.writeFileSync(accountPath(), '{"version":1');
    await expect(store.recover(email, recoveryKey, password)).rejects.toBeInstanceOf(
      AccountCorruptedError,
    );
  });

  it('still reports a genuinely missing account as AccountAuthError (no enumeration change)', async () => {
    await expect(store.signIn(email, password)).rejects.toBeInstanceOf(AccountAuthError);
  });

  it('a wrong-shaped but valid JSON file is corruption, not "no account"', async () => {
    fs.writeFileSync(accountPath(), '{}');
    await expect(store.signIn(email, password)).rejects.toBeInstanceOf(AccountCorruptedError);
  });

  it('keeps exists() true so setup cannot silently overwrite the damaged file', async () => {
    await store.signUp(email, password);
    fs.writeFileSync(accountPath(), '{"version":1');
    expect(store.exists()).toBe(true);
    await expect(store.signUp(email, password)).rejects.toBeInstanceOf(AccountExistsError);
  });

  it('the typed-DELETE reset still works with no unlock and removes the damage', async () => {
    await store.signUp(email, password);
    fs.writeFileSync(accountPath(), '{"version":1');
    expect(store.exists()).toBe(true);

    // Damaged file: no password can ever verify against it, so the reset must
    // not be blocked by the P2-14 password gate either.
    await store.deleteAccount('DELETE', password);

    expect(fs.existsSync(accountPath())).toBe(false);
    expect(store.exists()).toBe(false);
  });
});
