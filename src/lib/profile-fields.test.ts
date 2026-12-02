/**
 * Phase 3 P1 — disambiguation fields.
 *
 * The matcher can only disambiguate what the vault actually stores, and the vault
 * only stores what the profile writer accepts. These tests pin the full path:
 * profile -> encrypted envelope (no plaintext on the wire) -> ZIP -> parse back.
 */
import assert from 'node:assert/strict';
import { afterEach, beforeEach, describe, it } from 'node:test';
import type { AccountRecord, UserProfile, VaultData } from '../types/ghostledger';
import {
  saveProfileInVault,
  type UnlockedSession,
} from './account-vault';
import { setCsrfToken } from './api-client';
import { decryptVaultJson, importVaultKey, randomBytes } from './crypto';
import { exportVaultZipBundle } from './zip';
import { parseRestoreArchive } from './zip-import';

const T0 = 1_700_000_000_000;

const account: AccountRecord = {
  schema_version: 5,
  email: 'ada@example.test',
  created_at: T0,
  password_salt_b64: 'c2FsdA==',
  password_wrapped_master_b64: 'd3JhcA==',
  password_wrap_iv_b64: 'aXY=',
  recovery_salt_b64: 'c2FsdA==',
  recovery_wrapped_master_b64: 'd3JhcA==',
  recovery_wrap_iv_b64: 'aXY=',
  recovery_key_rotated_at: T0,
  iterations: 600_000,
};

const IDENTITY: UserProfile = {
  first_name: 'Ada',
  last_name: 'Lovelace',
  email: 'ada@example.test',
  phone: '+1 206 555 0142',
  city: 'Seattle',
  state: 'WA',
  street_address: '123 Analytical Engine Way',
  zip_code: '98101',
  birth_year: '1815',
  aliases: ['Augusta King'],
  alt_emails: ['ada.alt@example.test'],
  alt_phones: ['+1 206 555 0199'],
  broker_profile_urls: {},
  updated_at: T0,
};

const PII_STRINGS = [
  'Ada',
  'Lovelace',
  '206 555 0142',
  'Analytical Engine Way',
  '98101',
  '1815',
  'Augusta King',
  'ada.alt@example.test',
];

let syncBodies: Array<Record<string, unknown>>;
const realFetch = globalThis.fetch;

beforeEach(() => {
  setCsrfToken('test-csrf-token');
  syncBodies = [];
  globalThis.fetch = (async (_input: unknown, init: RequestInit = {}) => {
    if (init.body) syncBodies.push(JSON.parse(String(init.body)) as Record<string, unknown>);
    return new Response(JSON.stringify({ ok: true }), {
      status: 200,
      headers: { 'content-type': 'application/json' },
    });
  }) as typeof fetch;
});

afterEach(() => {
  globalThis.fetch = realFetch;
});

async function makeSession(): Promise<UnlockedSession> {
  const masterKeyBytes = randomBytes(32);
  const vault: VaultData = {
    schema_version: 6,
    created_at: T0 - 1000,
    profile: null,
    records: {},
    audit_log: [],
  };
  return {
    email: account.email,
    vaultKey: await importVaultKey(masterKeyBytes),
    masterKeyBytes,
    account,
    vault,
  };
}

describe('saveProfileInVault: disambiguation fields', () => {
  it('stores phone, street, ZIP and birth year instead of blanking them', async () => {
    const session = await makeSession();
    const saved = await saveProfileInVault(session, IDENTITY);

    assert.equal(saved.vault.profile?.phone, '+1 206 555 0142');
    assert.equal(saved.vault.profile?.street_address, '123 Analytical Engine Way');
    assert.equal(saved.vault.profile?.zip_code, '98101');
    assert.equal(saved.vault.profile?.birth_year, '1815');
    assert.deepEqual(saved.vault.profile?.alt_emails, ['ada.alt@example.test']);
    assert.deepEqual(saved.vault.profile?.alt_phones, ['+1 206 555 0199']);
  });

  it('keeps the account email locked, but accepts alternate addresses', async () => {
    const session = await makeSession();
    const saved = await saveProfileInVault(session, {
      ...IDENTITY,
      email: 'attacker@example.test',
    });
    assert.equal(saved.vault.profile?.email, account.email);
    assert.deepEqual(saved.vault.profile?.alt_emails, ['ada.alt@example.test']);
  });

  it('trims and de-duplicates alternate values, dropping blanks', async () => {
    const session = await makeSession();
    const saved = await saveProfileInVault(session, {
      ...IDENTITY,
      phone: '  +1 206 555 0142  ',
      alt_emails: [' ada.alt@example.test ', 'ADA.ALT@example.test', ''],
      alt_phones: ['  ', '+1 206 555 0199'],
    });
    assert.equal(saved.vault.profile?.phone, '+1 206 555 0142');
    assert.deepEqual(saved.vault.profile?.alt_emails, ['ada.alt@example.test']);
    assert.deepEqual(saved.vault.profile?.alt_phones, ['+1 206 555 0199']);
  });

  it('never puts the new fields on the wire in plaintext', async () => {
    const session = await makeSession();
    const saved = await saveProfileInVault(session, IDENTITY);

    assert.equal(syncBodies.length, 1, 'one vault sync');
    const envelope = String(syncBodies[0].vaultEnvelope);
    for (const secret of PII_STRINGS) {
      assert.ok(!envelope.includes(secret), `plaintext leaked into the envelope: ${secret}`);
    }

    // ...but the ciphertext really does carry them (not silently dropped).
    const parsed = JSON.parse(envelope) as { iv_b64: string; ciphertext_b64: string };
    const decrypted = await decryptVaultJson<VaultData>(
      saved.vaultKey,
      parsed.iv_b64,
      parsed.ciphertext_b64
    );
    assert.equal(decrypted.profile?.street_address, '123 Analytical Engine Way');
    assert.equal(decrypted.profile?.birth_year, '1815');
  });

  it('survives a ZIP export/import round-trip with every field intact', async () => {
    const session = await makeSession();
    const saved = await saveProfileInVault(session, IDENTITY);
    const zip = exportVaultZipBundle(saved.vault, saved.account);

    const parsed = await parseRestoreArchive(zip, { accountEmail: account.email });
    assert.deepEqual(parsed.profile, saved.vault.profile);
    assert.equal(parsed.profile?.zip_code, '98101');
    assert.deepEqual(parsed.profile?.alt_phones, ['+1 206 555 0199']);
  });
});
