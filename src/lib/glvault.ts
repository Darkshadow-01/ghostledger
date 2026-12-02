import type { AccountRecord, VaultData } from '../types/ghostledger';
import { PBKDF2_ITERATIONS, unwrapMasterKey, wrapMasterKey } from './crypto';
import { exportVaultZipBundle } from './zip';

/**
 * `.glvault` — the portable backup you can hand to a lawyer or keep on a USB stick.
 *
 * The compliance ZIP stays plaintext (that is its purpose: a third party must be able to
 * read it). This container wraps the exact same ZIP in PBKDF2-SHA256 (600k) + AES-256-GCM
 * under a user-chosen passphrase, so a backup can leave the machine without leaking the
 * whole vault to whoever finds it. Nothing here is server-visible.
 */
const FORMAT = 'ghostledger-glvault';
const VERSION = 1;
/** Bounds the KDF work a hostile file can demand before we even try to decrypt. */
const MIN_ITERATIONS = 100_000;
const MAX_ITERATIONS = 2_000_000;
export const MIN_GLVAULT_PASSPHRASE = 10;

interface GlvaultDocument {
  format: typeof FORMAT;
  version: typeof VERSION;
  kdf: { name: 'PBKDF2-SHA256'; iterations: number; salt_b64: string };
  cipher: { name: 'AES-GCM-256'; iv_b64: string };
  ciphertext_b64: string;
}

export async function exportVaultGlvault(
  vault: VaultData,
  account: AccountRecord,
  passphrase: string
): Promise<Uint8Array> {
  if (passphrase.length < MIN_GLVAULT_PASSPHRASE) {
    throw new Error(`Backup passphrase must be at least ${MIN_GLVAULT_PASSPHRASE} characters.`);
  }
  const zip = exportVaultZipBundle(vault, account);
  // wrapMasterKey/unwrapMasterKey are plain byte wrappers despite the name: any payload.
  const wrapped = await wrapMasterKey(zip, passphrase, PBKDF2_ITERATIONS);
  const doc: GlvaultDocument = {
    format: FORMAT,
    version: VERSION,
    kdf: { name: 'PBKDF2-SHA256', iterations: wrapped.iterations, salt_b64: wrapped.saltB64 },
    cipher: { name: 'AES-GCM-256', iv_b64: wrapped.ivB64 },
    ciphertext_b64: wrapped.wrappedB64,
  };
  return new TextEncoder().encode(JSON.stringify(doc));
}

/** Returns the ZIP bytes inside the container. Throws on wrong passphrase or tampering. */
export async function decryptGlvault(bytes: Uint8Array, passphrase: string): Promise<Uint8Array> {
  let doc: Partial<GlvaultDocument>;
  try {
    doc = JSON.parse(new TextDecoder().decode(bytes)) as Partial<GlvaultDocument>;
  } catch {
    throw new Error('Not a GhostLedger encrypted backup.');
  }
  if (doc.format !== FORMAT || doc.version !== VERSION) {
    throw new Error('Not a GhostLedger encrypted backup.');
  }
  const iterations = doc.kdf?.iterations;
  if (
    !Number.isSafeInteger(iterations) ||
    (iterations as number) < MIN_ITERATIONS ||
    (iterations as number) > MAX_ITERATIONS ||
    typeof doc.kdf?.salt_b64 !== 'string' ||
    typeof doc.cipher?.iv_b64 !== 'string' ||
    typeof doc.ciphertext_b64 !== 'string'
  ) {
    throw new Error('Encrypted backup is malformed.');
  }
  try {
    return await unwrapMasterKey(
      doc.ciphertext_b64,
      doc.cipher.iv_b64,
      doc.kdf.salt_b64,
      passphrase,
      iterations as number
    );
  } catch {
    // AES-GCM authentication failure: wrong passphrase, or the file was altered.
    throw new Error('Wrong backup passphrase or corrupted file.');
  }
}
