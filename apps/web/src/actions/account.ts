'use server';

import { AccountCorruptedError } from '@ghostledger/core';
import { getAccountStore } from '../lib/account-store';
import { getVault, resetVaultInstance } from '../lib/vault-instance';
import { saveProfileData } from './vault';

type ProfilePayload = Parameters<typeof saveProfileData>[0];
type SetupResult = { success: boolean; recoveryKey?: string; error?: string };
type AuthResult = { success: boolean; error?: string; /** True only for a damaged account file — no credential will ever work, so the UI must offer the delete/reset path instead of inviting retries (P1-5). */ corrupted?: boolean };
type KeyResult = { success: boolean; recoveryKey?: string; error?: string; corrupted?: boolean };

/** Maps the typed core error onto the action result without leaking internals. */
function authFailure(err: unknown, fallback: string): AuthResult {
  if (err instanceof AccountCorruptedError) {
    return { success: false, error: err.message, corrupted: true };
  }
  return { success: false, error: err instanceof Error ? err.message : fallback };
}

/** Local account state for the profile page — email is shown masked by default. */
export async function getAccountStatus(): Promise<{
  exists: boolean;
  email: string | null;
  corrupted: boolean;
}> {
  const store = getAccountStore();
  const exists = store.exists();
  if (!exists) return { exists: false, email: null, corrupted: false };
  try {
    return { exists: true, email: store.getEmail(), corrupted: false };
  } catch (err: unknown) {
    // Damaged file: the account still exists, it just has no readable email.
    // Never let a broken file take the whole profile page down (P1-5).
    if (err instanceof AccountCorruptedError) return { exists: true, email: null, corrupted: true };
    throw err;
  }
}

/**
 * First-run Setup save: creates the account (or signs in an existing one),
 * unlocks the vault with the account-wrapped master key (or a legacy
 * passphrase), then saves the profile. The recovery key is returned even
 * when the profile save fails — it is shown once and must not be lost.
 */
export async function setupAccount(data: {
  email: string;
  password: string;
  profile: ProfilePayload;
}): Promise<SetupResult> {
  try {
    const store = getAccountStore();
    const vault = getVault();
    let recoveryKey: string | undefined;
    if (store.exists()) {
      const key = await store.signIn(data.email, data.password);
      if (vault.isLocked()) await vault.unlockWithMasterKey(key);
    } else if (vault.exists()) {
      // Legacy passphrase vault, no account yet — migration is out of scope.
      await vault.unlock(data.password);
    } else {
      ({ recoveryKey } = await store.signUp(data.email, data.password));
      const key = await store.verifyPassword(data.password);
      await vault.unlockWithMasterKey(key);
    }
    const saved = await saveProfileData(data.profile);
    if (!saved.success) return { success: false, recoveryKey, error: saved.error };
    return { success: true, recoveryKey };
  } catch (err: unknown) {
    return { success: false, error: err instanceof Error ? err.message : 'Failed to set up vault.' };
  }
}

/** /signup: creates the account + empty vault, returns the recovery key once. */
export async function signUpAccount(email: string, password: string): Promise<SetupResult> {
  try {
    const store = getAccountStore();
    const vault = getVault();
    const { recoveryKey } = await store.signUp(email, password);
    const key = await store.verifyPassword(password);
    if (vault.isLocked()) await vault.unlockWithMasterKey(key);
    return { success: true, recoveryKey };
  } catch (err: unknown) {
    return { success: false, error: err instanceof Error ? err.message : 'Failed to create account.' };
  }
}

/** /signin: email + password sign-in, unlocks the vault with the master key. */
export async function signInAccount(email: string, password: string): Promise<AuthResult> {
  try {
    const store = getAccountStore();
    const vault = getVault();
    const key = await store.signIn(email, password);
    if (vault.isLocked()) await vault.unlockWithMasterKey(key);
    return { success: true };
  } catch (err: unknown) {
    return authFailure(err, 'Failed to sign in.');
  }
}

/**
 * Unlock modal: password only — the single local account is already known.
 * Branches: account vault → Argon2id verify; legacy vault → passphrase;
 * nothing yet → point the user at Setup instead of silently creating a vault.
 */
export async function unlockWithPassword(password: string): Promise<AuthResult> {
  try {
    const store = getAccountStore();
    const vault = getVault();
    if (store.exists()) {
      const key = await store.verifyPassword(password);
      if (vault.isLocked()) await vault.unlockWithMasterKey(key);
    } else if (vault.exists()) {
      await vault.unlock(password);
    } else {
      return { success: false, error: 'No local account yet — set up your vault first.' };
    }
    return { success: true };
  } catch (err: unknown) {
    return authFailure(err, 'Failed to unlock vault.');
  }
}

/** Offline recovery: no email field — the account email is read locally. */
export async function recoverAccount(recoveryKey: string, newPassword: string): Promise<KeyResult> {
  try {
    const store = getAccountStore();
    const email = store.getEmail();
    if (!email) return { success: false, error: 'No local account on this device.' };
    const { masterKey, recoveryKey: rotated } = await store.recover(email, recoveryKey, newPassword);
    const vault = getVault();
    if (vault.isLocked()) await vault.unlockWithMasterKey(masterKey);
    return { success: true, recoveryKey: rotated };
  } catch (err: unknown) {
    if (err instanceof AccountCorruptedError) {
      return { success: false, error: err.message, corrupted: true };
    }
    return { success: false, error: err instanceof Error ? err.message : 'Recovery failed.' };
  }
}

/** Re-wraps the master key under a new password; vault data stays readable. */
export async function changeAccountPassword(
  currentPassword: string,
  newPassword: string,
): Promise<AuthResult> {
  try {
    await getAccountStore().changePassword(currentPassword, newPassword);
    return { success: true };
  } catch (err: unknown) {
    return { success: false, error: err instanceof Error ? err.message : 'Password change failed.' };
  }
}

/** Invalidates the old recovery key and returns the new one exactly once. */
export async function rotateRecoveryKey(password: string): Promise<KeyResult> {
  try {
    const recoveryKey = await getAccountStore().rotateRecoveryKey(password);
    return { success: true, recoveryKey };
  } catch (err: unknown) {
    return { success: false, error: err instanceof Error ? err.message : 'Rotation failed.' };
  }
}

/** Typed-confirmation + current-password delete: core verifies the password
 *  before touching any file (P2-14), same bar as wipeAllData. */
export async function deleteAccount(
  confirmation: string,
  currentPassword: string,
): Promise<AuthResult> {
  try {
    await getAccountStore().deleteAccount(confirmation, currentPassword);
    resetVaultInstance();
    return { success: true };
  } catch (err: unknown) {
    return { success: false, error: err instanceof Error ? err.message : 'Delete failed.' };
  }
}
