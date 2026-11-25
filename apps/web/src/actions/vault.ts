'use server';

import { getVault, resetVaultInstance } from '../lib/vault-instance';
import { getAccountStore } from '../lib/account-store';
import type { Profile, Address, Phone } from '@ghostledger/core';

export async function getVaultStatus(): Promise<{ exists: boolean; isLocked: boolean }> {
  const vault = getVault();
  return {
    exists: vault.exists(),
    isLocked: vault.isLocked(),
  };
}

export async function lockVault(): Promise<void> {
  const vault = getVault();
  vault.lock();
}

/** Counts shown in the Wipe modal inventory — local reads only, zero PII. */
export async function getWipeInventory(): Promise<{
  brokerRecords: number;
  evidenceScreenshots: number;
  ledgerEntries: number;
  profileFields: number;
}> {
  const vault = getVault();
  const records = vault.getBrokerRecords();
  const evidenceScreenshots = records.reduce(
    (n, r) => n + vault.getEvidenceForRecord(r.id).length,
    0,
  );
  const profile = vault.getProfile();
  const addresses = vault.getAddresses();
  const phones = vault.getPhones();
  const profileFields = [
    profile?.name_first,
    profile?.name_last,
    profile?.email,
    profile?.dob_year !== undefined ? String(profile.dob_year) : undefined,
    addresses[0]?.city,
    addresses[0]?.state,
    addresses[0]?.zip,
    phones[0]?.number,
  ].filter((v) => v !== undefined && v !== '').length;

  return {
    brokerRecords: records.length,
    evidenceScreenshots,
    ledgerEntries: vault.getAuditLog().length,
    profileFields,
  };
}

export async function getProfileData(): Promise<{
  profile: Profile | null;
  addresses: Address[];
  phones: Phone[];
}> {
  const vault = getVault();
  let profile: Profile | null = null;
  try {
    profile = vault.getProfile();
  } catch {
    // Legacy pre-v2 profile (missing email) fails Zod loudly on read.
    // Surface as an empty form so the user can re-save a valid profile —
    // no error detail (or PII) is echoed.
    profile = null;
  }
  return {
    profile,
    addresses: vault.getAddresses(),
    phones: vault.getPhones(),
  };
}

export async function saveProfileData(data: {
  name_first: string;
  name_last: string;
  name_middle?: string;
  email: string;
  dob_year?: number;
  dob_month?: number;
  dob_day?: number;
  addresses: Array<{
    id?: string;
    city: string;
    state: string;
    zip?: string;
    street?: string;
    is_current: boolean;
  }>;
  phones: Array<{
    id?: string;
    number: string;
    label?: 'mobile' | 'home' | 'work';
  }>;
}): Promise<{ success: boolean; error?: string }> {
  try {
    const vault = getVault();
    vault.saveProfile({
      name_first: data.name_first,
      name_last: data.name_last,
      name_middle: data.name_middle || undefined,
      email: data.email,
      dob_year: data.dob_year ? Number(data.dob_year) : undefined,
      dob_month: data.dob_month ? Number(data.dob_month) : undefined,
      dob_day: data.dob_day ? Number(data.dob_day) : undefined,
    });

    for (const a of data.addresses) {
      vault.addAddress({
        id: a.id ?? crypto.randomUUID(),
        city: a.city,
        state: a.state.toUpperCase(),
        zip: a.zip || undefined,
        street: a.street || undefined,
        is_current: a.is_current,
      });
    }

    for (const p of data.phones) {
      vault.addPhone({
        id: p.id ?? crypto.randomUUID(),
        number: p.number,
        label: p.label ?? undefined,
      });
    }

    return { success: true };
  } catch (err: unknown) {
    return {
      success: false,
      error: err instanceof Error ? err.message : 'Failed to save profile.',
    };
  }
}

/**
 * Verified wipe of all local data. Account vault: the password is verified
 * first (AccountAuthError before any file is touched), then account + vault
 * are removed together. Legacy vault: core verifies the passphrase against
 * the encrypted DB first (VaultAuthError before anything is deleted), then
 * removes db, meta, sidecars, and the screenshots directory.
 */
export async function wipeAllData(passphrase: string): Promise<{ success: boolean; error?: string }> {
  try {
    const store = getAccountStore();
    const vault = getVault();
    if (store.exists()) {
      await store.verifyPassword(passphrase);
      await store.deleteAccount('DELETE');
      resetVaultInstance();
    } else {
      await vault.wipe(passphrase);
    }
    return { success: true };
  } catch (err: unknown) {
    return {
      success: false,
      error: err instanceof Error ? err.message : 'Failed to wipe vault.',
    };
  }
}

export async function getAuditLogs(): Promise<Array<{ id: string; action: string; broker_id: string | null; timestamp: number; details: string | null }>> {
  const vault = getVault();
  return vault.getAuditLog();
}
