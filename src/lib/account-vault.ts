import type {
  AccountRecord,
  AuditAction,
  AuditEntry,
  BrokerRecord,
  CustomBroker,
  EvidenceItem,
  Jurisdiction,
  LedgerVerificationResult,
  RecordState,
  ServerUserPayload,
  UserProfile,
  VaultData,
  VaultExposureState,
} from '../types/ghostledger';
import { createDefaultExposureState, normalizeExposureState } from './exposure';
import { MIN_PASSWORD_LENGTH } from './auth-validation';
import {
  changePasswordOnServer,
  confirmResetOnServer,
  deleteAccountOnServer,
  recoverChallengeOnServer,
  recoverCommitOnServer,
  resetChallengeOnServer,
  rotateRecoveryOnServer,
  signinOnServer,
  signupOnServer,
  syncVaultOnServer,
} from './api-client';
import { BROKER_MAP, BROKER_SPECS } from './brokers';
import { nextCustomBrokerId, resolveSpec, validateCustomBrokerInput } from './custom-brokers';
import {
  PBKDF2_ITERATIONS,
  dataUrlSha256Hex,
  decryptVaultJson,
  encryptVaultJson,
  generateRecoveryKey,
  generateUuid,
  importVaultKey,
  normalizeRecoveryKey,
  randomBytes,
  sha256Hex,
  unwrapMasterKey,
  wrapMasterKey,
} from './crypto';
import { hydrateEvidenceBlobs, stripEvidenceBlobs } from './evidence-blobs';
import { normalizeEvidenceOrigins } from './evidence-helper';
import { sanitizeEvidenceDataUrl, sanitizeHttpsUrl } from './sanitize';
import { assertValidTransition, nextRecheckAt } from './state-machine';
import { parseRestoreArchive } from './zip-import';

const GENESIS_HASH = '0'.repeat(64);
const LEGACY_STORAGE_KEYS = ['ghostledger.account.v1', 'ghostledger.vault.v1'];

/** v6 bound `entry.id` into the ledger pre-image; v5 chains still load and re-stamp. */
export const CURRENT_SCHEMA_VERSION = 6;
export type VaultSchemaVersion = 5 | typeof CURRENT_SCHEMA_VERSION;

interface EncryptedVaultEnvelope {
  schema_version: 5;
  iv_b64: string;
  ciphertext_b64: string;
}

function clearLegacyLocalStorage(): void {
  try {
    for (const k of LEGACY_STORAGE_KEYS) {
      localStorage.removeItem(k);
    }
  } catch {
    // Ignore restricted storage contexts
  }
}

async function computeRecoveryVerifier(recoveryKey: string): Promise<string> {
  return sha256Hex(`gl-recovery-verifier-v1:${normalizeRecoveryKey(recoveryKey)}`);
}

/**
 * Each wrap stores its own PBKDF2 count. Envelopes created before the per-wrap fields existed
 * carry one shared `iterations` value that applied to both wraps — falling back to it keeps
 * those accounts readable without ever reinterpreting a wrap at a newer count.
 */
export function passwordWrapIterations(account: AccountRecord): number {
  return account.password_iterations ?? account.iterations;
}

export function recoveryWrapIterations(account: AccountRecord): number {
  return account.recovery_iterations ?? account.iterations;
}

function createInitialRecords(): Record<string, BrokerRecord> {
  const out: Record<string, BrokerRecord> = {};
  const now = Date.now();
  for (const spec of BROKER_SPECS) {
    out[spec.id] = {
      broker_id: spec.id,
      state: 'not_scanned',
      profile_url: '',
      submitted_at: null,
      confirmed_at: null,
      recheck_due: null,
      last_checked_at: null,
      updated_at: now,
      evidence: [],
    };
  }
  return out;
}

function ensureAllBrokersPresent(vault: VaultData): VaultData {
  const nextRecords = { ...vault.records };
  const now = Date.now();
  for (const spec of BROKER_SPECS) {
    if (!nextRecords[spec.id]) {
      nextRecords[spec.id] = {
        broker_id: spec.id,
        state: 'not_scanned',
        profile_url: '',
        submitted_at: null,
        confirmed_at: null,
        recheck_due: null,
        last_checked_at: null,
        updated_at: now,
        evidence: [],
      };
    }
  }
  return { ...vault, records: nextRecords };
}

async function computeEntryHash(
  entry: Omit<AuditEntry, 'entry_hash'>,
  schemaVersion: VaultSchemaVersion = CURRENT_SCHEMA_VERSION
): Promise<string> {
  const canonical = [
    entry.prev_hash,
    String(entry.seq),
    String(entry.timestamp),
    entry.action,
    entry.broker_id ?? '-',
    entry.from_state ?? '-',
    entry.to_state ?? '-',
    entry.summary,
  ];
  if (schemaVersion >= 6) canonical.push(entry.id);
  return sha256Hex(canonical.join('|'));
}

export async function verifyLedgerChain(
  entries: AuditEntry[],
  schemaVersion: VaultSchemaVersion = CURRENT_SCHEMA_VERSION
): Promise<LedgerVerificationResult> {
  let expectedPrev = GENESIS_HASH;
  for (let i = 0; i < entries.length; i += 1) {
    const entry = entries[i];
    if (entry.seq !== i + 1) {
      return {
        valid: false,
        count: entries.length,
        broken_at_seq: entry.seq,
        reason: `Sequence mismatch at entry ${i + 1}`,
      };
    }
    if (entry.prev_hash !== expectedPrev) {
      return {
        valid: false,
        count: entries.length,
        broken_at_seq: entry.seq,
        reason: `Previous hash mismatch at sequence ${entry.seq}`,
      };
    }
    const recomputed = await computeEntryHash(
      {
        seq: entry.seq,
        id: entry.id,
        timestamp: entry.timestamp,
        action: entry.action,
        broker_id: entry.broker_id,
        from_state: entry.from_state,
        to_state: entry.to_state,
        summary: entry.summary,
        prev_hash: entry.prev_hash,
      },
      schemaVersion
    );
    if (recomputed !== entry.entry_hash) {
      return {
        valid: false,
        count: entries.length,
        broken_at_seq: entry.seq,
        reason: `Digest mismatch at sequence ${entry.seq}`,
      };
    }
    expectedPrev = entry.entry_hash;
  }
  return { valid: true, count: entries.length, broken_at_seq: null, reason: null };
}

/**
 * v5 → v6 ledger migration: `entry.id` joined the pre-image, so every digest — and every
 * `prev_hash` link after it — has to be recomputed in sequence.
 *
 * Returns `null` instead of re-stamping when the legacy chain does not verify: a broken
 * chain must keep reporting broken rather than be laundered into a valid-looking v6 one.
 */
export async function migrateAuditLogV5ToV6(log: AuditEntry[]): Promise<AuditEntry[] | null> {
  if (log.length === 0) return [];
  const legacy = await verifyLedgerChain(log, 5);
  if (!legacy.valid) return null;
  const migrated: AuditEntry[] = [];
  let prev = GENESIS_HASH;
  for (const entry of log) {
    const base: Omit<AuditEntry, 'entry_hash'> = {
      seq: entry.seq,
      id: entry.id,
      timestamp: entry.timestamp,
      action: entry.action,
      broker_id: entry.broker_id,
      from_state: entry.from_state,
      to_state: entry.to_state,
      summary: entry.summary,
      prev_hash: prev,
    };
    const entry_hash = await computeEntryHash(base);
    migrated.push({ ...base, entry_hash });
    prev = entry_hash;
  }
  return migrated;
}

async function migrateVaultToCurrent(vault: VaultData): Promise<VaultData> {
  if (vault.schema_version >= CURRENT_SCHEMA_VERSION) return vault;
  const audit_log = await migrateAuditLogV5ToV6(vault.audit_log);
  // Chain already broken: stay v5 so the UI keeps surfacing it as broken.
  if (!audit_log) return vault;
  return { ...vault, schema_version: CURRENT_SCHEMA_VERSION, audit_log };
}

async function appendAuditEntry(
  vault: VaultData,
  params: {
    action: AuditAction;
    broker_id: string | null;
    from_state: RecordState | null;
    to_state: RecordState | null;
    summary: string;
    timestamp?: number;
  }
): Promise<AuditEntry> {
  const prev = vault.audit_log[vault.audit_log.length - 1];
  const prevHash = prev ? prev.entry_hash : GENESIS_HASH;
  const seq = vault.audit_log.length + 1;
  const base: Omit<AuditEntry, 'entry_hash'> = {
    seq,
    id: generateUuid(),
    timestamp: params.timestamp ?? Date.now(),
    action: params.action,
    broker_id: params.broker_id,
    from_state: params.from_state,
    to_state: params.to_state,
    summary: params.summary,
    prev_hash: prevHash,
  };
  const entry_hash = await computeEntryHash(base);
  return { ...base, entry_hash };
}

async function serializeVaultEnvelope(vaultKey: CryptoKey, vault: VaultData): Promise<string> {
  // Evidence bytes leave the envelope here and travel as encrypted blobs; every read path
  // re-attaches them, so callers only ever see inline data_urls.
  const { ivB64, ciphertextB64 } = await encryptVaultJson(
    vaultKey,
    await stripEvidenceBlobs(vaultKey, vault)
  );
  const envelope: EncryptedVaultEnvelope = {
    schema_version: 5,
    iv_b64: ivB64,
    ciphertext_b64: ciphertextB64,
  };
  return JSON.stringify(envelope);
}

async function deserializeVaultEnvelope(vaultKey: CryptoKey, rawEnvelope: string): Promise<VaultData> {
  const envelope = JSON.parse(rawEnvelope) as EncryptedVaultEnvelope;
  const decrypted = await hydrateEvidenceBlobs(
    vaultKey,
    await decryptVaultJson<VaultData>(vaultKey, envelope.iv_b64, envelope.ciphertext_b64)
  );
  const withBrokers = ensureAllBrokersPresent(decrypted);
  return migrateVaultToCurrent(
    normalizeEvidenceOrigins({
      ...withBrokers,
      exposure: normalizeExposureState(decrypted.exposure),
    })
  );
}

export interface UnlockedSession {
  email: string;
  vaultKey: CryptoKey;
  masterKeyBytes: Uint8Array;
  vault: VaultData;
  account: AccountRecord;
}

/**
 * Wipe the session's symmetric key material just before the reference is dropped on lock.
 * `masterKeyBytes` is a plain Uint8Array and is filled with 0x00. The `vaultKey` CryptoKey
 * is non-extractable, so its raw bytes live inside the WebCrypto implementation and can
 * only be dereferenced here — we do not claim it is zeroed.
 */
export function zeroSession(session: UnlockedSession): void {
  session.masterKeyBytes.fill(0);
}

async function unlockFromServerUser(
  user: ServerUserPayload,
  password: string
): Promise<UnlockedSession> {
  const account = JSON.parse(user.accountEnvelope) as AccountRecord;
  const masterKeyBytes = await unwrapMasterKey(
    account.password_wrapped_master_b64,
    account.password_wrap_iv_b64,
    account.password_salt_b64,
    password,
    passwordWrapIterations(account)
  );
  const vaultKey = await importVaultKey(masterKeyBytes);
  const vault = await deserializeVaultEnvelope(vaultKey, user.vaultEnvelope);

  return {
    email: user.email,
    vaultKey,
    masterKeyBytes,
    vault,
    account,
  };
}

export async function createLocalAccount(params: {
  email: string;
  password: string;
}): Promise<{ session: UnlockedSession; recoveryKey: string }> {
  const normalizedEmail = params.email.trim().toLowerCase();
  if (!normalizedEmail || !normalizedEmail.includes('@')) {
    throw new Error('Enter a valid email address.');
  }
  if (params.password.length < MIN_PASSWORD_LENGTH) {
    throw new Error('Password must be at least 10 characters.');
  }

  const masterKeyBytes = randomBytes(32);
  const recoveryKey = generateRecoveryKey();
  const [pwWrap, recWrap, vaultKey, recoveryVerifier] = await Promise.all([
    wrapMasterKey(masterKeyBytes, params.password, PBKDF2_ITERATIONS),
    wrapMasterKey(masterKeyBytes, recoveryKey, PBKDF2_ITERATIONS),
    importVaultKey(masterKeyBytes),
    computeRecoveryVerifier(recoveryKey),
  ]);

  const now = Date.now();
  const account: AccountRecord = {
    schema_version: 5,
    email: normalizedEmail,
    created_at: now,
    password_salt_b64: pwWrap.saltB64,
    password_wrapped_master_b64: pwWrap.wrappedB64,
    password_wrap_iv_b64: pwWrap.ivB64,
    recovery_salt_b64: recWrap.saltB64,
    recovery_wrapped_master_b64: recWrap.wrappedB64,
    recovery_wrap_iv_b64: recWrap.ivB64,
    recovery_key_rotated_at: now,
    iterations: PBKDF2_ITERATIONS,
    password_iterations: PBKDF2_ITERATIONS,
    recovery_iterations: PBKDF2_ITERATIONS,
  };

  const initialVault: VaultData = {
    schema_version: CURRENT_SCHEMA_VERSION,
    created_at: now,
    profile: null,
    records: createInitialRecords(),
    audit_log: [],
    exposure: createDefaultExposureState(),
  };
  const firstEntry = await appendAuditEntry(initialVault, {
    action: 'vault_created',
    broker_id: null,
    from_state: null,
    to_state: null,
    summary: 'Initialized AES-GCM-256 encrypted vault and hash-chained ledger',
    timestamp: now,
  });
  initialVault.audit_log.push(firstEntry);

  const vaultEnvelope = await serializeVaultEnvelope(vaultKey, initialVault);
  const accountEnvelope = JSON.stringify(account);

  const created = await signupOnServer({
    email: normalizedEmail,
    password: params.password,
    recoveryVerifier,
    accountEnvelope,
    vaultEnvelope,
  });

  clearLegacyLocalStorage();

  return {
    recoveryKey,
    session: {
      email: created.user.email,
      vaultKey,
      masterKeyBytes,
      vault: initialVault,
      account,
    },
  };
}

export async function signInLocalAccount(params: {
  email: string;
  password: string;
  /**
   * Required by MFA-enabled accounts. Resolves with the challenge response once the second
   * factor has been verified — the caller owns the prompt UI and its retries, so a failed
   * code never aborts sign-in from here. Rejecting aborts before the vault is touched.
   */
  promptMfa?: (
    challengeToken: string
  ) => Promise<{ authenticated: true; csrfToken: string; user: ServerUserPayload }>;
}): Promise<UnlockedSession> {
  const normalizedEmail = params.email.trim().toLowerCase();
  let response = await signinOnServer({
    email: normalizedEmail,
    password: params.password,
  });
  if ('mfaRequired' in response) {
    if (!params.promptMfa) {
      throw new Error('This account requires a two-factor code.');
    }
    response = await params.promptMfa(response.challengeToken);
  }
  clearLegacyLocalStorage();
  try {
    const session = await unlockFromServerUser(response.user, params.password);
    return await upgradePasswordWrapIfLegacy(session, params.password);
  } catch {
    throw new Error('Unable to decrypt vault with provided credentials.');
  }
}

/**
 * Phase-in of the PBKDF2 iteration bump: when a legacy wrap (fewer iterations than the current
 * policy) is unlocked with the password, re-wrap it at the current count and persist it. The
 * recovery wrap is deliberately left untouched — re-wrapping it would require the recovery key.
 * Any failure leaves the session exactly as unlocked; the upgrade retries on the next sign-in.
 */
async function upgradePasswordWrapIfLegacy(
  session: UnlockedSession,
  password: string
): Promise<UnlockedSession> {
  if (passwordWrapIterations(session.account) >= PBKDF2_ITERATIONS) {
    return session;
  }
  try {
    const pwWrap = await wrapMasterKey(session.masterKeyBytes, password, PBKDF2_ITERATIONS);
    const updated: AccountRecord = {
      ...session.account,
      password_salt_b64: pwWrap.saltB64,
      password_wrapped_master_b64: pwWrap.wrappedB64,
      password_wrap_iv_b64: pwWrap.ivB64,
      iterations: PBKDF2_ITERATIONS,
      password_iterations: PBKDF2_ITERATIONS,
      recovery_iterations: recoveryWrapIterations(session.account),
    };
    const vaultEnvelope = await serializeVaultEnvelope(session.vaultKey, session.vault);
    await syncVaultOnServer({
      vaultEnvelope,
      accountEnvelope: JSON.stringify(updated),
      nextRecheckAt: nextRecheckAt(session.vault.records),
    });
    return { ...session, account: updated };
  } catch {
    return session;
  }
}

export async function recoverAccountOffline(params: {
  email: string;
  recoveryKey: string;
  newPassword: string;
}): Promise<UnlockedSession> {
  const normalizedEmail = params.email.trim().toLowerCase();
  const normalizedKey = normalizeRecoveryKey(params.recoveryKey);
  if (params.newPassword.length < MIN_PASSWORD_LENGTH) {
    throw new Error('New password must be at least 10 characters.');
  }

  const recoveryVerifier = await computeRecoveryVerifier(normalizedKey);
  const challenge = await recoverChallengeOnServer({
    email: normalizedEmail,
    recoveryVerifier,
  });

  const account = JSON.parse(challenge.accountEnvelope) as AccountRecord;
  let masterKeyBytes: Uint8Array;
  try {
    masterKeyBytes = await unwrapMasterKey(
      account.recovery_wrapped_master_b64,
      account.recovery_wrap_iv_b64,
      account.recovery_salt_b64,
      normalizedKey,
      recoveryWrapIterations(account)
    );
  } catch {
    throw new Error('Recovery key or account email could not be verified.');
  }

  const vaultKey = await importVaultKey(masterKeyBytes);
  const vault = await deserializeVaultEnvelope(vaultKey, challenge.vaultEnvelope);
  const pwWrap = await wrapMasterKey(masterKeyBytes, params.newPassword, PBKDF2_ITERATIONS);

  const updatedAccount: AccountRecord = {
    ...account,
    password_salt_b64: pwWrap.saltB64,
    password_wrapped_master_b64: pwWrap.wrappedB64,
    password_wrap_iv_b64: pwWrap.ivB64,
    iterations: PBKDF2_ITERATIONS,
    password_iterations: PBKDF2_ITERATIONS,
    // Freeze the recovery wrap's count: only the password wrap was re-wrapped here.
    recovery_iterations: recoveryWrapIterations(account),
  };

  const auditEntry = await appendAuditEntry(vault, {
    action: 'password_changed',
    broker_id: null,
    from_state: null,
    to_state: null,
    summary: 'Password reset using offline recovery key',
  });
  const nextVault: VaultData = {
    ...vault,
    audit_log: [...vault.audit_log, auditEntry],
  };

  const vaultEnvelope = await serializeVaultEnvelope(vaultKey, nextVault);
  const accountEnvelope = JSON.stringify(updatedAccount);

  const committed = await recoverCommitOnServer({
    email: normalizedEmail,
    recoveryVerifier,
    newPassword: params.newPassword,
    accountEnvelope,
    vaultEnvelope,
  });

  clearLegacyLocalStorage();

  return {
    email: committed.user.email,
    vaultKey,
    masterKeyBytes,
    vault: nextVault,
    account: updatedAccount,
  };
}

export async function completeTimedPasswordReset(params: {
  token: string;
  newPassword: string;
  recoveryKey: string;
}): Promise<{ session: UnlockedSession }> {
  if (params.newPassword.length < MIN_PASSWORD_LENGTH) {
    throw new Error('New password must be at least 10 characters.');
  }

  const trimmedRec = (params.recoveryKey || '').trim();
  if (trimmedRec) {
    const normalizedKey = normalizeRecoveryKey(trimmedRec);
    // Both reset factors travel together: the verifier unlocks the envelopes
    // from the challenge (P0-1 — validate is metadata-only), then the key
    // itself unwraps the account below.
    const recoveryVerifier = await computeRecoveryVerifier(normalizedKey);
    const challenge = await resetChallengeOnServer({
      token: params.token,
      recoveryVerifier,
    });
    const existingAccount = JSON.parse(challenge.accountEnvelope) as AccountRecord;
    let masterKeyBytes: Uint8Array;
    try {
      masterKeyBytes = await unwrapMasterKey(
        existingAccount.recovery_wrapped_master_b64,
        existingAccount.recovery_wrap_iv_b64,
        existingAccount.recovery_salt_b64,
        normalizedKey,
        recoveryWrapIterations(existingAccount)
      );
    } catch {
      throw new Error('Recovery key could not unwrap your existing vault.');
    }

    const [vaultKey, pwWrap] = await Promise.all([
      importVaultKey(masterKeyBytes),
      wrapMasterKey(masterKeyBytes, params.newPassword, PBKDF2_ITERATIONS),
    ]);
    const vault = await deserializeVaultEnvelope(vaultKey, challenge.vaultEnvelope);
    const auditEntry = await appendAuditEntry(vault, {
      action: 'password_changed',
      broker_id: null,
      from_state: null,
      to_state: null,
      summary: 'Password reset via single-use 15-minute reset link (vault preserved)',
    });
    const nextVault: VaultData = {
      ...vault,
      audit_log: [...vault.audit_log, auditEntry],
    };
    const updatedAccount: AccountRecord = {
      ...existingAccount,
      password_salt_b64: pwWrap.saltB64,
      password_wrapped_master_b64: pwWrap.wrappedB64,
      password_wrap_iv_b64: pwWrap.ivB64,
      iterations: PBKDF2_ITERATIONS,
      password_iterations: PBKDF2_ITERATIONS,
      recovery_iterations: recoveryWrapIterations(existingAccount),
    };

    const vaultEnvelope = await serializeVaultEnvelope(vaultKey, nextVault);
    const committed = await confirmResetOnServer({
      token: params.token,
      newPassword: params.newPassword,
      recoveryVerifier,
      accountEnvelope: JSON.stringify(updatedAccount),
      vaultEnvelope,
    });

    return {
      session: {
        email: committed.user.email,
        vaultKey,
        masterKeyBytes,
        vault: nextVault,
        account: updatedAccount,
      },
    };
  }

  // A reset link alone must never re-initialize the vault: without the offline
  // recovery key there is no proof of account ownership, so the existing vault
  // is never discarded here.
  throw new Error(
    'Your offline recovery key is required to reset your password. A reset link by itself cannot replace your encrypted vault.'
  );
}

export async function changeLocalPassword(
  session: UnlockedSession,
  currentPassword: string,
  newPassword: string
): Promise<UnlockedSession> {
  if (newPassword.length < MIN_PASSWORD_LENGTH) {
    throw new Error('New password must be at least 10 characters.');
  }
  try {
    await unwrapMasterKey(
      session.account.password_wrapped_master_b64,
      session.account.password_wrap_iv_b64,
      session.account.password_salt_b64,
      currentPassword,
      passwordWrapIterations(session.account)
    );
  } catch {
    throw new Error('Current password is incorrect.');
  }

  const pwWrap = await wrapMasterKey(session.masterKeyBytes, newPassword, PBKDF2_ITERATIONS);
  const updatedAccount: AccountRecord = {
    ...session.account,
    password_salt_b64: pwWrap.saltB64,
    password_wrapped_master_b64: pwWrap.wrappedB64,
    password_wrap_iv_b64: pwWrap.ivB64,
    iterations: PBKDF2_ITERATIONS,
    password_iterations: PBKDF2_ITERATIONS,
    // Freeze the recovery wrap's count: only the password wrap was re-wrapped here.
    recovery_iterations: recoveryWrapIterations(session.account),
  };
  const auditEntry = await appendAuditEntry(session.vault, {
    action: 'password_changed',
    broker_id: null,
    from_state: null,
    to_state: null,
    summary: 'Account & vault password updated',
  });
  const nextVault: VaultData = {
    ...session.vault,
    audit_log: [...session.vault.audit_log, auditEntry],
  };

  const vaultEnvelope = await serializeVaultEnvelope(session.vaultKey, nextVault);
  await changePasswordOnServer({
    currentPassword,
    newPassword,
    accountEnvelope: JSON.stringify(updatedAccount),
    vaultEnvelope,
  });

  return {
    ...session,
    account: updatedAccount,
    vault: nextVault,
  };
}

export async function rotateRecoveryKey(
  session: UnlockedSession,
  currentPassword: string
): Promise<{ session: UnlockedSession; recoveryKey: string }> {
  try {
    await unwrapMasterKey(
      session.account.password_wrapped_master_b64,
      session.account.password_wrap_iv_b64,
      session.account.password_salt_b64,
      currentPassword,
      passwordWrapIterations(session.account)
    );
  } catch {
    throw new Error('Current password is incorrect.');
  }

  const newRecoveryKey = generateRecoveryKey();
  const [recWrap, recoveryVerifier] = await Promise.all([
    wrapMasterKey(session.masterKeyBytes, newRecoveryKey, PBKDF2_ITERATIONS),
    computeRecoveryVerifier(newRecoveryKey),
  ]);
  const now = Date.now();
  const updatedAccount: AccountRecord = {
    ...session.account,
    recovery_salt_b64: recWrap.saltB64,
    recovery_wrapped_master_b64: recWrap.wrappedB64,
    recovery_wrap_iv_b64: recWrap.ivB64,
    recovery_key_rotated_at: now,
    recovery_iterations: PBKDF2_ITERATIONS,
    // Freeze the password wrap's count: only the recovery wrap was re-wrapped here.
    password_iterations: passwordWrapIterations(session.account),
  };

  const auditEntry = await appendAuditEntry(session.vault, {
    action: 'recovery_rotated',
    broker_id: null,
    from_state: null,
    to_state: null,
    summary: 'Rotated offline recovery key (previous recovery key invalidated)',
    timestamp: now,
  });
  const nextVault: VaultData = {
    ...session.vault,
    audit_log: [...session.vault.audit_log, auditEntry],
  };

  const vaultEnvelope = await serializeVaultEnvelope(session.vaultKey, nextVault);
  await rotateRecoveryOnServer({
    currentPassword,
    recoveryVerifier,
    accountEnvelope: JSON.stringify(updatedAccount),
    vaultEnvelope,
  });

  return {
    recoveryKey: newRecoveryKey,
    session: {
      ...session,
      account: updatedAccount,
      vault: nextVault,
    },
  };
}

/** Trim, drop blanks, de-duplicate case-insensitively, cap the list. */
function cleanList(values: string[] | undefined, cap = 5): string[] {
  const out: string[] = [];
  const seen = new Set<string>();
  for (const raw of values ?? []) {
    const value = raw.trim();
    if (!value) continue;
    const key = value.toLowerCase();
    if (seen.has(key)) continue;
    seen.add(key);
    out.push(value);
    if (out.length >= cap) break;
  }
  return out;
}

export async function saveProfileInVault(
  session: UnlockedSession,
  profile: UserProfile
): Promise<UnlockedSession> {
  const now = Date.now();
  const existing = session.vault.profile;
  const lockedFirstName = existing?.first_name?.trim()
    ? existing.first_name.trim()
    : profile.first_name.trim();
  const lockedLastName = existing?.last_name?.trim()
    ? existing.last_name.trim()
    : profile.last_name.trim();
  const lockedEmail = existing?.email?.trim() || session.email;

  const normalizedProfile: UserProfile = {
    first_name: lockedFirstName,
    last_name: lockedLastName,
    email: lockedEmail,
    phone: profile.phone.trim(),
    city: profile.city.trim(),
    state: profile.state.trim(),
    street_address: profile.street_address.trim(),
    zip_code: profile.zip_code.trim(),
    birth_year: profile.birth_year.trim(),
    alt_emails: cleanList(profile.alt_emails ?? existing?.alt_emails),
    alt_phones: cleanList(profile.alt_phones ?? existing?.alt_phones),
    aliases: profile.aliases ?? existing?.aliases ?? [],
    broker_profile_urls: existing?.broker_profile_urls ?? {},
    updated_at: now,
  };

  const nextVault: VaultData = {
    ...session.vault,
    profile: normalizedProfile,
  };
  const auditEntry = await appendAuditEntry(nextVault, {
    action: 'save_profile',
    broker_id: null,
    from_state: null,
    to_state: null,
    summary: 'Updated encrypted data profile',
    timestamp: now,
  });
  nextVault.audit_log = [...nextVault.audit_log, auditEntry];

  const vaultEnvelope = await serializeVaultEnvelope(session.vaultKey, nextVault);
  await syncVaultOnServer({ vaultEnvelope, nextRecheckAt: nextRecheckAt(nextVault.records) });

  return { ...session, vault: nextVault };
}

export async function saveExposureInVault(
  session: UnlockedSession,
  exposure: VaultExposureState,
  action: 'exposure_updated' | 'exposure_suppressed',
  summary: string
): Promise<UnlockedSession> {
  const now = Date.now();
  const normalized = normalizeExposureState(exposure);
  const nextVault: VaultData = {
    ...session.vault,
    exposure: normalized,
  };
  const auditEntry = await appendAuditEntry(nextVault, {
    action,
    broker_id: null,
    from_state: null,
    to_state: null,
    summary,
    timestamp: now,
  });
  nextVault.audit_log = [...nextVault.audit_log, auditEntry];

  const vaultEnvelope = await serializeVaultEnvelope(session.vaultKey, nextVault);
  await syncVaultOnServer({ vaultEnvelope, nextRecheckAt: nextRecheckAt(nextVault.records) });

  return { ...session, vault: nextVault };
}

export async function mutateBrokerState(
  session: UnlockedSession,
  params: {
    brokerId: string;
    targetState: RecordState | null;
    profileUrl?: string;
    evidence?: {
      kind: EvidenceItem['kind'];
      /** Required: every artifact states the strength of the claim it supports. */
      origin: EvidenceItem['origin'];
      file_name: string;
      mime_type: string;
      data_url: string;
      note: string;
      taken_at?: number;
    };
    auditAction?: AuditAction;
    auditSummary: string;
    now?: number;
    recheckDueOverride?: number;
  }
): Promise<UnlockedSession> {
  const existing = session.vault.records[params.brokerId];
  // Catalog first, then the vault's own custom brokers: every state transition
  // and evidence path resolves through here, so one fix covers them all.
  const spec = resolveSpec(session.vault, params.brokerId);
  if (!existing || !spec) {
    throw new Error(`Unknown broker: ${params.brokerId}`);
  }

  let sanitizedProfileUrl = existing.profile_url;
  if (params.profileUrl !== undefined) {
    const trimmedUrl = params.profileUrl.trim();
    if (!trimmedUrl) {
      sanitizedProfileUrl = '';
    } else {
      const safe = sanitizeHttpsUrl(trimmedUrl);
      if (!safe) {
        throw new Error('Listing URL must begin with https:// and contain a valid web address.');
      }
      sanitizedProfileUrl = safe;
    }
  }

  const now = params.now ?? Date.now();
  let newEvidenceItem: EvidenceItem | undefined;
  if (params.evidence) {
    const safeDataUrl = sanitizeEvidenceDataUrl(params.evidence.data_url);
    if (!safeDataUrl) {
      throw new Error('Evidence capture requires a valid PNG, JPEG, or WebP image payload.');
    }
    const sha256 = await dataUrlSha256Hex(safeDataUrl);
    newEvidenceItem = {
      id: generateUuid(),
      broker_id: params.brokerId,
      kind: params.evidence.kind,
      origin: params.evidence.origin,
      file_name: params.evidence.file_name,
      mime_type: params.evidence.mime_type,
      data_url: safeDataUrl,
      sha256,
      taken_at: params.evidence.taken_at ?? now,
      note: params.auditSummary,
    };
  }

  const fromState = existing.state;
  const finalState = params.targetState ?? existing.state;

  if (params.targetState !== null) {
    assertValidTransition(existing, params.targetState, newEvidenceItem);
  }

  const recheckMs = spec.recheck_days * 24 * 60 * 60 * 1000;
  let submittedAt = existing.submitted_at;
  let confirmedAt = existing.confirmed_at;
  let recheckDue = existing.recheck_due;

  if (finalState === 'submitted' && (fromState !== 'submitted' || !submittedAt)) {
    submittedAt = now;
    recheckDue = now + recheckMs;
  } else if (finalState === 'awaiting_email') {
    if (!submittedAt) submittedAt = now;
    recheckDue = now + recheckMs;
  } else if (finalState === 'confirmed_removed') {
    confirmedAt = now;
    recheckDue = now + recheckMs;
  } else if (finalState === 'reappeared') {
    recheckDue = now + 7 * 24 * 60 * 60 * 1000;
  } else if (params.auditAction === 'recheck' && params.targetState === null) {
    recheckDue = now + recheckMs;
  }

  if (params.recheckDueOverride !== undefined) {
    recheckDue = params.recheckDueOverride;
  }

  const updatedRecord: BrokerRecord = {
    ...existing,
    state: finalState,
    profile_url: sanitizedProfileUrl,
    submitted_at: submittedAt,
    confirmed_at: confirmedAt,
    recheck_due: recheckDue,
    last_checked_at: now,
    updated_at: now,
    evidence: newEvidenceItem ? [...existing.evidence, newEvidenceItem] : existing.evidence,
  };

  const nextVault: VaultData = {
    ...session.vault,
    records: {
      ...session.vault.records,
      [params.brokerId]: updatedRecord,
    },
  };

  const auditEntry = await appendAuditEntry(nextVault, {
    action: params.auditAction ?? (params.targetState === null ? 'recheck' : 'state_transition'),
    broker_id: params.brokerId,
    from_state: fromState,
    to_state: finalState,
    summary: params.auditSummary,
    timestamp: now,
  });
  nextVault.audit_log = [...nextVault.audit_log, auditEntry];

  const vaultEnvelope = await serializeVaultEnvelope(session.vaultKey, nextVault);
  await syncVaultOnServer({ vaultEnvelope, nextRecheckAt: nextRecheckAt(nextVault.records) });

  return { ...session, vault: nextVault };
}

/**
 * Adds a user-defined broker: definition + seeded record + hash-chained audit
 * entry, persisted through the same encrypted envelope as every other mutation.
 * The audit summary carries the broker name only — no profile PII enters the
 * ledger, and the definition itself never leaves the client in plaintext.
 */
export async function addCustomBroker(
  session: UnlockedSession,
  params: {
    name: string;
    opt_out_url: string;
    jurisdiction: Jurisdiction;
    recheck_days: number;
    now?: number;
  }
): Promise<UnlockedSession> {
  const validated = validateCustomBrokerInput(params);
  const existing = session.vault.custom_brokers ?? [];
  if (existing.some((cb) => cb.domain === validated.domain)) {
    throw new Error(`A custom broker for ${validated.domain} already exists.`);
  }

  const now = params.now ?? Date.now();
  const broker: CustomBroker = {
    id: nextCustomBrokerId(session.vault, validated.name),
    name: validated.name,
    domain: validated.domain,
    opt_out_url: validated.opt_out_url,
    jurisdiction: validated.jurisdiction,
    recheck_days: validated.recheck_days,
    created_at: now,
  };

  const nextVault: VaultData = {
    ...session.vault,
    custom_brokers: [...existing, broker],
    records: {
      ...session.vault.records,
      [broker.id]: {
        broker_id: broker.id,
        state: 'not_scanned',
        profile_url: '',
        submitted_at: null,
        confirmed_at: null,
        recheck_due: null,
        last_checked_at: null,
        updated_at: now,
        evidence: [],
      },
    },
  };

  const auditEntry = await appendAuditEntry(nextVault, {
    action: 'custom_broker_added',
    broker_id: broker.id,
    from_state: null,
    to_state: null,
    summary: broker.name,
    timestamp: now,
  });
  nextVault.audit_log = [...nextVault.audit_log, auditEntry];

  const vaultEnvelope = await serializeVaultEnvelope(session.vaultKey, nextVault);
  await syncVaultOnServer({ vaultEnvelope, nextRecheckAt: nextRecheckAt(nextVault.records) });

  return { ...session, vault: nextVault };
}

export async function updateCustomBroker(
  session: UnlockedSession,
  params: {
    id: string;
    name?: string;
    opt_out_url?: string;
    jurisdiction?: Jurisdiction;
    recheck_days?: number;
    now?: number;
  }
): Promise<UnlockedSession> {
  const existing = session.vault.custom_brokers ?? [];
  if (BROKER_MAP[params.id]) {
    throw new Error('Built-in catalog brokers cannot be edited here.');
  }
  const current = existing.find((cb) => cb.id === params.id);
  if (!current) {
    throw new Error(`Unknown custom broker: ${params.id}.`);
  }

  const validated = validateCustomBrokerInput({
    name: params.name ?? current.name,
    opt_out_url: params.opt_out_url ?? current.opt_out_url,
    jurisdiction: params.jurisdiction ?? current.jurisdiction,
    recheck_days: params.recheck_days ?? current.recheck_days,
  });
  if (validated.domain !== current.domain) {
    const clashing = existing.some(
      (cb) => cb.id !== current.id && cb.domain === validated.domain
    );
    if (clashing) {
      throw new Error(`A custom broker for ${validated.domain} already exists.`);
    }
  }

  const now = params.now ?? Date.now();
  const updated: CustomBroker = {
    ...current,
    name: validated.name,
    domain: validated.domain,
    opt_out_url: validated.opt_out_url,
    jurisdiction: validated.jurisdiction,
    recheck_days: validated.recheck_days,
    // id, created_at and every record/evidence reference stay untouched.
  };

  const nextVault: VaultData = {
    ...session.vault,
    custom_brokers: existing.map((cb) => (cb.id === current.id ? updated : cb)),
  };

  const auditEntry = await appendAuditEntry(nextVault, {
    action: 'custom_broker_updated',
    broker_id: updated.id,
    from_state: null,
    to_state: null,
    summary: updated.name,
    timestamp: now,
  });
  nextVault.audit_log = [...nextVault.audit_log, auditEntry];

  const vaultEnvelope = await serializeVaultEnvelope(session.vaultKey, nextVault);
  await syncVaultOnServer({ vaultEnvelope, nextRecheckAt: nextRecheckAt(nextVault.records) });

  return { ...session, vault: nextVault };
}

export async function deleteCustomBroker(
  session: UnlockedSession,
  params: { id: string; confirmationText: string; now?: number }
): Promise<UnlockedSession> {
  const existing = session.vault.custom_brokers ?? [];
  if (BROKER_MAP[params.id]) {
    throw new Error('Built-in catalog brokers cannot be deleted here.');
  }
  const current = existing.find((cb) => cb.id === params.id);
  if (!current) {
    throw new Error(`Unknown custom broker: ${params.id}.`);
  }
  if (params.confirmationText !== current.name) {
    throw new Error(`Type the broker name exactly ("${current.name}") to confirm deletion.`);
  }

  const now = params.now ?? Date.now();
  const nextRecords = { ...session.vault.records };
  delete nextRecords[current.id];

  const nextVault: VaultData = {
    ...session.vault,
    custom_brokers: existing.filter((cb) => cb.id !== current.id),
    records: nextRecords,
  };

  const auditEntry = await appendAuditEntry(nextVault, {
    action: 'custom_broker_deleted',
    broker_id: current.id,
    from_state: null,
    to_state: null,
    summary: current.name,
    timestamp: now,
  });
  nextVault.audit_log = [...nextVault.audit_log, auditEntry];

  const vaultEnvelope = await serializeVaultEnvelope(session.vaultKey, nextVault);
  await syncVaultOnServer({ vaultEnvelope, nextRecheckAt: nextRecheckAt(nextVault.records) });

  return { ...session, vault: nextVault };
}

/**
 * Immediate vault sync: pushes the current envelope plus the bare
 * nextRecheckAt integer (and the recheck-alerts flag when provided) without
 * waiting for the next vault mutation — used when the Profile toggle flips so
 * an "enable while already overdue" vault schedules right away.
 */
export async function syncVaultNow(
  session: UnlockedSession,
  opts?: { recheckAlertsEnabled?: boolean }
): Promise<void> {
  const vaultEnvelope = await serializeVaultEnvelope(session.vaultKey, session.vault);
  await syncVaultOnServer({
    vaultEnvelope,
    nextRecheckAt: nextRecheckAt(session.vault.records),
    ...(opts?.recheckAlertsEnabled !== undefined
      ? { recheckAlertsEnabled: opts.recheckAlertsEnabled }
      : {}),
  });
}

export async function wipeLocalAccountAndVault(
  session: UnlockedSession,
  password: string,
  confirmationText: string
): Promise<void> {
  if (confirmationText.trim() !== 'DELETE') {
    throw new Error('Type DELETE exactly to confirm vault destruction.');
  }
  try {
    await unwrapMasterKey(
      session.account.password_wrapped_master_b64,
      session.account.password_wrap_iv_b64,
      session.account.password_salt_b64,
      password,
      passwordWrapIterations(session.account)
    );
  } catch {
    throw new Error('Wipe rejected: incorrect password. Nothing was deleted.');
  }

  await deleteAccountOnServer({ password, confirmationText });
  clearLegacyLocalStorage();
}

/**
 * Stage 2.7 Wave A — restore a GhostLedger backup ZIP over the active vault.
 *
 * Gates: password proof (same unwrap as wipe), explicit RESTORE confirmation,
 * then full archive validation (ZIP-slip, bounds, CRC-32, evidence SHA-256,
 * audit hash chain) in zip-import.ts. The session reference only changes after
 * the re-encrypted envelope has synced, so any failure leaves the vault as it
 * was. `exposure` and `created_at` stay active-side: they are never exported.
 */
export async function restoreVaultFromZip(
  session: UnlockedSession,
  bytes: Uint8Array,
  opts: { password: string; confirmationText: string; now?: number }
): Promise<UnlockedSession> {
  try {
    await unwrapMasterKey(
      session.account.password_wrapped_master_b64,
      session.account.password_wrap_iv_b64,
      session.account.password_salt_b64,
      opts.password,
      passwordWrapIterations(session.account)
    );
  } catch {
    throw new Error('Restore rejected: incorrect password. Nothing was changed.');
  }
  if (opts.confirmationText.trim() !== 'RESTORE') {
    throw new Error('Type RESTORE exactly to confirm restoring over your current vault.');
  }

  const restored = await parseRestoreArchive(bytes, { accountEmail: session.account.email });

  let evidenceCount = 0;
  for (const record of Object.values(restored.records)) evidenceCount += record.evidence.length;

  const nextVault: VaultData = {
    schema_version: CURRENT_SCHEMA_VERSION,
    created_at: session.vault.created_at,
    profile: restored.profile,
    records: restored.records,
    custom_brokers: restored.custom_brokers,
    audit_log: restored.audit_log,
    exposure: session.vault.exposure,
  };

  const entry = await appendAuditEntry(nextVault, {
    action: 'vault_restored',
    broker_id: null,
    from_state: null,
    to_state: null,
    summary: `Restored ${Object.keys(restored.records).length} broker records, ${evidenceCount} evidence file(s), ${restored.audit_log.length} audit entries from backup ZIP`,
    timestamp: opts.now ?? Date.now(),
  });
  nextVault.audit_log = [...nextVault.audit_log, entry];

  const check = await verifyLedgerChain(nextVault.audit_log);
  if (!check.valid) {
    throw new Error('Restore rejected: audit ledger chain is broken.');
  }

  const vaultEnvelope = await serializeVaultEnvelope(session.vaultKey, nextVault);
  await syncVaultOnServer({ vaultEnvelope, nextRecheckAt: nextRecheckAt(nextVault.records) });

  return { ...session, vault: nextVault };
}
