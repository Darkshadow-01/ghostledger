import crypto from 'node:crypto';

/**
 * At-rest encryption for TOTP seeds (P0-2): `user_mfa.secret_b64` must never
 * hold raw key bytes. Format: `v1:<iv b64>:<tag b64>:<ciphertext b64>`,
 * AES-256-GCM under an HKDF-derived key from MFA_ENCRYPTION_KEY.
 */
export function encryptMfaSecret(plainB64: string, key: Buffer): string {
  const iv = crypto.randomBytes(12);
  const cipher = crypto.createCipheriv('aes-256-gcm', key, iv);
  const ct = Buffer.concat([cipher.update(Buffer.from(plainB64, 'base64')), cipher.final()]);
  return `v1:${iv.toString('base64')}:${cipher.getAuthTag().toString('base64')}:${ct.toString('base64')}`;
}

/**
 * Returns the plaintext base64 seed. Rows without the `v1:` prefix are
 * pre-migration plaintext and pass through verbatim (`legacy: true`) so the
 * caller can rewrite them encrypted on first read (lazy migration).
 * Throws when the ciphertext is tampered with or the key does not match.
 */
export function decryptMfaSecret(stored: string, key: Buffer): { plainB64: string; legacy: boolean } {
  if (!stored.startsWith('v1:')) return { plainB64: stored, legacy: true };
  const [ivB64, tagB64, ctB64] = stored.slice(3).split(':');
  if (!ivB64 || !tagB64 || !ctB64) throw new Error('malformed v1 MFA secret');
  const decipher = crypto.createDecipheriv('aes-256-gcm', key, Buffer.from(ivB64, 'base64'));
  decipher.setAuthTag(Buffer.from(tagB64, 'base64'));
  const plain = Buffer.concat([decipher.update(Buffer.from(ctB64, 'base64')), decipher.final()]);
  return { plainB64: plain.toString('base64'), legacy: false };
}
