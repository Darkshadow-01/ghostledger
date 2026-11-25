/**
 * On-device account store — email + password + one-time recovery key wrapping
 * the vault master key (Slice 2, plan §5).
 *
 * Model: signUp generates a random 32-byte master key (the vault's SQLCipher
 * key material) and stores it twice in `account.json` — wrapped under Argon2id
 * (m=65536, t=3, p=4) of the password and of the recovery key, via AES-256-GCM.
 * Password change / recovery / rotation only re-wrap: the master key never
 * changes, so vault data stays readable without re-encryption.
 *
 * Rules: no network imports (zero egress); every auth failure throws the same
 * AccountAuthError with one fixed message (no account enumeration), and the
 * unknown-email / no-account paths still pay for a full Argon2id derivation
 * (no timing oracle); zero PII in errors or filenames (`account.json`).
 */

import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import * as argon2 from 'argon2';

export class AccountAuthError extends Error {
  constructor(message = 'Invalid email or password.') {
    super(message);
    this.name = 'AccountAuthError';
  }
}

/**
 * The account file exists but cannot be read or understood. Distinct from
 * AccountAuthError on purpose: a damaged file means no credential will ever
 * work, so the user must be told the truth instead of being left to retry
 * forever (HARDENING-AUDIT.md P1-5).
 */
export class AccountCorruptedError extends Error {
  constructor(message = 'Local account file is damaged.') {
    super(message);
    this.name = 'AccountCorruptedError';
  }
}

export class AccountConfirmationError extends Error {
  constructor(message = 'Type DELETE exactly to confirm.') {
    super(message);
    this.name = 'AccountConfirmationError';
  }
}

export class AccountExistsError extends Error {
  constructor(message = 'An account already exists on this device.') {
    super(message);
    this.name = 'AccountExistsError';
  }
}

export class AccountValidationError extends Error {
  constructor(message: string) {
    super(message);
    this.name = 'AccountValidationError';
  }
}

export interface LocalAccountStoreConfig {
  vaultDir: string;
}

/** One wrapped master key: Argon2id-derived KEK → AES-256-GCM (iv|tag|ct hex). */
interface WrappedKey {
  saltHex: string;
  wrappedHex: string;
}

interface AccountFile {
  version: number;
  email: string;
  password: WrappedKey;
  recovery: WrappedKey;
  createdAt: number;
}

const MIN_PASSWORD_LENGTH = 12;
const DELETE_CONFIRMATION = 'DELETE';
const ACCOUNT_FILE = 'account.json';
/** 16-byte fixed salt for the always-on derivation when no account exists. */
const DUMMY_SALT_HEX = '0f0e0d0c0b0a09080706050403020100';
const VAULT_FILES = ['vault.db', 'vault.meta.json'] as const;

function validateEmail(email: string): void {
  if (!/^[^\s@]+@[^\s@]+$/.test(email)) {
    throw new AccountValidationError('Enter a valid email address.');
  }
}

function validatePassword(password: string): void {
  if (password.length < MIN_PASSWORD_LENGTH) {
    throw new AccountValidationError(`Password must be at least ${MIN_PASSWORD_LENGTH} characters.`);
  }
}

async function deriveKey(secret: string, saltHex: string): Promise<Buffer> {
  return argon2.hash(secret, {
    type: argon2.argon2id,
    salt: Buffer.from(saltHex, 'hex'),
    memoryCost: 65536,
    timeCost: 3,
    parallelism: 4,
    hashLength: 32,
    raw: true,
  });
}

async function wrapKey(secret: string, masterKey: string): Promise<WrappedKey> {
  const salt = crypto.randomBytes(16);
  const kek = await deriveKey(secret, salt.toString('hex'));
  const iv = crypto.randomBytes(12);
  const cipher = crypto.createCipheriv('aes-256-gcm', kek, iv);
  const ct = Buffer.concat([cipher.update(masterKey, 'utf8'), cipher.final()]);
  return {
    saltHex: salt.toString('hex'),
    wrappedHex: Buffer.concat([iv, cipher.getAuthTag(), ct]).toString('hex'),
  };
}

/** Opens a wrapped key with an already-derived KEK; null on any auth failure. */
function openWrapped(blob: WrappedKey, kek: Buffer): string | null {
  try {
    const raw = Buffer.from(blob.wrappedHex, 'hex');
    const decipher = crypto.createDecipheriv('aes-256-gcm', kek, raw.subarray(0, 12));
    decipher.setAuthTag(raw.subarray(12, 28));
    return Buffer.concat([decipher.update(raw.subarray(28)), decipher.final()]).toString('utf8');
  } catch {
    return null;
  }
}

/** Unambiguous alphabet (no I/L/O/U/0/1) for the recovery key. */
const RECOVERY_ALPHABET = 'ABCDEFGHJKMNPQRSTVWXYZ23456789';

/** 20 unbiased chars grouped GL-XXXX-XXXX-XXXX-XXXX-XXXX (design pages 07–09). */
function generateRecoveryKey(): string {
  const groups: string[] = [];
  for (let g = 0; g < 5; g++) {
    let group = '';
    for (let i = 0; i < 4; i++) {
      group += RECOVERY_ALPHABET[crypto.randomInt(0, RECOVERY_ALPHABET.length)];
    }
    groups.push(group);
  }
  return `GL-${groups.join('-')}`;
}

export class LocalAccountStore {
  private readonly vaultDir: string;
  private readonly accountPath: string;

  constructor(config: LocalAccountStoreConfig) {
    this.vaultDir = config.vaultDir;
    this.accountPath = path.join(config.vaultDir, ACCOUNT_FILE);
  }

  /** Whether an account file exists in this vault directory. */
  exists(): boolean {
    return fs.existsSync(this.accountPath);
  }

  /** The stored account email, or null when no account exists. */
  getEmail(): string | null {
    return this.readAccount()?.email ?? null;
  }

  /**
   * Verifies the account password and returns the master key hex.
   * Same no-enumeration shape as signIn, without needing the email —
   * used by the unlock modal and wipe, where the single local account
   * is already known.
   */
  async verifyPassword(password: string): Promise<string> {
    const account = this.readAccount();
    const kek = await deriveKey(password, account?.password.saltHex ?? DUMMY_SALT_HEX);
    const masterKey = account ? openWrapped(account.password, kek) : null;
    if (!account || !masterKey) {
      throw new AccountAuthError();
    }
    return masterKey;
  }

  /** Creates the account + master key; returns the recovery key exactly once. */
  async signUp(email: string, password: string): Promise<{ recoveryKey: string }> {
    if (this.exists()) {
      throw new AccountExistsError();
    }
    validateEmail(email);
    validatePassword(password);
    // A vault without an account is an unconverted (passphrase-era) vault:
    // writing here would orphan its key material — migration must go first.
    if (VAULT_FILES.some((name) => fs.existsSync(path.join(this.vaultDir, name)))) {
      throw new AccountValidationError('An existing vault must be converted before sign-up.');
    }
    const masterKey = crypto.randomBytes(32).toString('hex');
    const recoveryKey = generateRecoveryKey();
    const account: AccountFile = {
      version: 1,
      email,
      password: await wrapKey(password, masterKey),
      recovery: await wrapKey(recoveryKey, masterKey),
      createdAt: Date.now(),
    };
    fs.writeFileSync(this.accountPath, JSON.stringify(account, null, 2), { encoding: 'utf-8', mode: 0o600 });
    // mode only applies when the file is created — re-chmod so a pre-existing
    // 0644 account file is repaired on every write (P1-3 / P3-19).
    fs.chmodSync(this.accountPath, 0o600);
    return { recoveryKey };
  }

  /** Returns the master key hex, or AccountAuthError (identical shape, no enumeration). */
  async signIn(email: string, password: string): Promise<string> {
    const account = this.readAccount();
    const kek = await deriveKey(password, account?.password.saltHex ?? DUMMY_SALT_HEX);
    const masterKey = account ? openWrapped(account.password, kek) : null;
    if (!account || !masterKey || account.email !== email) {
      throw new AccountAuthError();
    }
    return masterKey;
  }

  /** One-time recovery: validates the key, resets the password, rotates the key. */
  async recover(
    email: string,
    recoveryKey: string,
    newPassword: string,
  ): Promise<{ masterKey: string; recoveryKey: string }> {
    validatePassword(newPassword);
    const account = this.readAccount();
    // Users retype keys by hand: accept any case/whitespace around the groups.
    const key = recoveryKey.trim().toUpperCase();
    const kek = await deriveKey(key, account?.recovery.saltHex ?? DUMMY_SALT_HEX);
    const masterKey = account ? openWrapped(account.recovery, kek) : null;
    if (!account || !masterKey || account.email !== email) {
      throw new AccountAuthError();
    }
    const rotatedKey = generateRecoveryKey();
    account.password = await wrapKey(newPassword, masterKey);
    account.recovery = await wrapKey(rotatedKey, masterKey);
    this.writeAccount(account);
    return { masterKey, recoveryKey: rotatedKey };
  }

  /** Re-wraps the master key under a new password; vault data stays readable. */
  async changePassword(currentPassword: string, newPassword: string): Promise<void> {
    validatePassword(newPassword);
    const account = this.readAccount();
    const kek = await deriveKey(currentPassword, account?.password.saltHex ?? DUMMY_SALT_HEX);
    const masterKey = account ? openWrapped(account.password, kek) : null;
    if (!account || !masterKey) {
      throw new AccountAuthError();
    }
    account.password = await wrapKey(newPassword, masterKey);
    this.writeAccount(account);
  }

  /** Generates a fresh recovery key (invalidating the old one) and returns it once. */
  async rotateRecoveryKey(password: string): Promise<string> {
    const account = this.readAccount();
    const kek = await deriveKey(password, account?.password.saltHex ?? DUMMY_SALT_HEX);
    const masterKey = account ? openWrapped(account.password, kek) : null;
    if (!account || !masterKey) {
      throw new AccountAuthError();
    }
    const freshKey = generateRecoveryKey();
    account.recovery = await wrapKey(freshKey, masterKey);
    this.writeAccount(account);
    return freshKey;
  }

  /** Deletes account + vault only on the exact typed confirmation 'DELETE'. */
  /**
   * Destroys the account and the vault. Two proofs, in order: the exact
   * typed confirmation (cheap, no Argon2id) and then the current password —
   * the same bar `Vault.wipe` enforces, so nothing is deleted on a guess
   * (HARDENING-AUDIT.md P2-14).
   *
   * A damaged account file can never verify a password (P1-5): that error is
   * deliberately not rethrown, because typed DELETE is the only escape from
   * the dead end it creates.
   */
  async deleteAccount(confirmation: string, currentPassword: string): Promise<void> {
    if (confirmation !== DELETE_CONFIRMATION) {
      throw new AccountConfirmationError();
    }
    try {
      await this.verifyPassword(currentPassword);
    } catch (err: unknown) {
      if (!(err instanceof AccountCorruptedError)) throw err;
    }
    fs.rmSync(this.vaultDir, { recursive: true, force: true });
  }

  /**
   * null only when no account file exists at all. A file that is present but
   * unreadable or malformed throws AccountCorruptedError instead of being
   * silently downgraded to "no account" — that downgrade is what turned a
   * truncated file into a permanent dead end (P1-5).
   */
  private readAccount(): AccountFile | null {
    let raw: string;
    try {
      raw = fs.readFileSync(this.accountPath, 'utf-8');
    } catch (err: unknown) {
      if ((err as NodeJS.ErrnoException).code === 'ENOENT') return null;
      throw new AccountCorruptedError();
    }

    let parsed: unknown;
    try {
      parsed = JSON.parse(raw);
    } catch {
      throw new AccountCorruptedError();
    }

    const candidate = parsed as AccountFile | null;
    if (
      typeof candidate !== 'object' ||
      candidate === null ||
      typeof candidate.email !== 'string' ||
      typeof candidate.password?.saltHex !== 'string' ||
      typeof candidate.recovery?.saltHex !== 'string'
    ) {
      throw new AccountCorruptedError();
    }
    return candidate;
  }

  private writeAccount(account: AccountFile): void {
    fs.writeFileSync(this.accountPath, JSON.stringify(account, null, 2), { encoding: 'utf-8', mode: 0o600 });
    // mode only applies when the file is created — re-chmod so a pre-existing
    // 0644 account file is repaired on every write (P1-3 / P3-19).
    fs.chmodSync(this.accountPath, 0o600);
  }
}
