import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import { zeroSession, type UnlockedSession } from './account-vault';
import type { AccountRecord, VaultData } from '../types/ghostledger';

function makeSession(byteLength = 32): UnlockedSession {
  return {
    email: 'lock-test@example.test',
    // Non-extractable key: zeroSession must not touch it, only dereference the session.
    vaultKey: {} as CryptoKey,
    masterKeyBytes: new Uint8Array(byteLength).map((_, i) => (i % 251) + 1),
    vault: {} as VaultData,
    account: {} as AccountRecord,
  };
}

function allZero(bytes: Uint8Array): boolean {
  for (const byte of bytes) {
    if (byte !== 0) return false;
  }
  return true;
}

describe('zeroSession', () => {
  it('fills every byte of masterKeyBytes with 0x00', () => {
    const session = makeSession(32);
    assert.equal(allZero(session.masterKeyBytes), false, 'fixture must start non-zero');
    zeroSession(session);
    assert.equal(session.masterKeyBytes.length, 32, 'length is preserved, not detached');
    assert.equal(allZero(session.masterKeyBytes), true);
  });

  it('is idempotent: a second call zeroes again without throwing', () => {
    const session = makeSession(48);
    zeroSession(session);
    zeroSession(session);
    assert.equal(allZero(session.masterKeyBytes), true);
    // The rest of the session stays intact so a stray post-lock read fails loudly
    // (zeros) rather than silently using stale key material.
    assert.equal(session.email, 'lock-test@example.test');
    assert.equal(session.masterKeyBytes.length, 48);
  });

  it('zeroes a non-multiple-of-8 length too (no 64-bit write past the end)', () => {
    const session = makeSession(13);
    zeroSession(session);
    assert.equal(allZero(session.masterKeyBytes), true);
  });
});
