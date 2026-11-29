// OWASP 2023 floor for PBKDF2-HMAC-SHA256 is 600,000 iterations. Existing envelopes keep the
// count they were created with (account.password_iterations / recovery_iterations) and are
// upgraded on the next credential change — never silently reinterpreted at a new count.
const PBKDF2_ITERATIONS = 600_000;
const RECOVERY_ALPHABET = '23456789ABCDEFGHJKLMNPQRSTUVWXYZ';

function toBase64(bytes: Uint8Array): string {
  let binary = '';
  for (let i = 0; i < bytes.length; i += 1) {
    binary += String.fromCharCode(bytes[i]);
  }
  return btoa(binary);
}

function fromBase64(b64: string): Uint8Array {
  const binary = atob(b64);
  const out = new Uint8Array(binary.length);
  for (let i = 0; i < binary.length; i += 1) {
    out[i] = binary.charCodeAt(i);
  }
  return out;
}

function toArrayBuffer(bytes: Uint8Array): ArrayBuffer {
  const copy = new Uint8Array(bytes.byteLength);
  copy.set(bytes);
  return copy.buffer;
}

export function randomBytes(length: number): Uint8Array {
  const out = new Uint8Array(length);
  crypto.getRandomValues(out);
  return out;
}

export function generateUuid(): string {
  if (typeof crypto.randomUUID === 'function') {
    return crypto.randomUUID();
  }
  const b = randomBytes(16);
  b[6] = (b[6] & 0x0f) | 0x40;
  b[8] = (b[8] & 0x3f) | 0x80;
  const hex = Array.from(b, (x) => x.toString(16).padStart(2, '0')).join('');
  return `${hex.slice(0, 8)}-${hex.slice(8, 12)}-${hex.slice(12, 16)}-${hex.slice(16, 20)}-${hex.slice(20)}`;
}

export async function sha256Hex(input: string | Uint8Array): Promise<string> {
  const bytes = typeof input === 'string' ? new TextEncoder().encode(input) : input;
  const digest = await crypto.subtle.digest('SHA-256', toArrayBuffer(bytes));
  return Array.from(new Uint8Array(digest), (b) => b.toString(16).padStart(2, '0')).join('');
}

export async function dataUrlSha256Hex(dataUrl: string): Promise<string> {
  const commaIdx = dataUrl.indexOf(',');
  if (commaIdx !== -1 && dataUrl.slice(0, commaIdx).includes(';base64')) {
    const raw = fromBase64(dataUrl.slice(commaIdx + 1));
    return sha256Hex(raw);
  }
  return sha256Hex(dataUrl);
}

export function generateRecoveryKey(): string {
  const raw = randomBytes(20);
  const chars: string[] = [];
  for (let i = 0; i < 20; i += 1) {
    chars.push(RECOVERY_ALPHABET[raw[i] % RECOVERY_ALPHABET.length]);
  }
  const groups = [
    chars.slice(0, 4).join(''),
    chars.slice(4, 8).join(''),
    chars.slice(8, 12).join(''),
    chars.slice(12, 16).join(''),
    chars.slice(16, 20).join(''),
  ];
  return `GL-${groups.join('-')}`;
}

export function normalizeRecoveryKey(input: string): string {
  const cleaned = input.trim().toUpperCase().replace(/[^A-Z0-9]/g, '');
  const body = cleaned.startsWith('GL') ? cleaned.slice(2) : cleaned;
  if (body.length !== 20) {
    return input.trim().toUpperCase();
  }
  return `GL-${body.slice(0, 4)}-${body.slice(4, 8)}-${body.slice(8, 12)}-${body.slice(12, 16)}-${body.slice(16, 20)}`;
}

export async function deriveWrappingKey(
  secret: string,
  saltB64: string,
  iterations = PBKDF2_ITERATIONS
): Promise<CryptoKey> {
  const keyMaterial = await crypto.subtle.importKey(
    'raw',
    new TextEncoder().encode(secret),
    'PBKDF2',
    false,
    ['deriveKey']
  );
  return crypto.subtle.deriveKey(
    {
      name: 'PBKDF2',
      salt: toArrayBuffer(fromBase64(saltB64)),
      iterations,
      hash: 'SHA-256',
    },
    keyMaterial,
    { name: 'AES-GCM', length: 256 },
    false,
    ['encrypt', 'decrypt']
  );
}

export async function wrapMasterKey(
  masterKeyBytes: Uint8Array,
  secret: string,
  iterations = PBKDF2_ITERATIONS
): Promise<{ saltB64: string; wrappedB64: string; ivB64: string; iterations: number }> {
  const salt = randomBytes(16);
  const iv = randomBytes(12);
  const saltB64 = toBase64(salt);
  const wrappingKey = await deriveWrappingKey(secret, saltB64, iterations);
  const ciphertext = await crypto.subtle.encrypt(
    { name: 'AES-GCM', iv: toArrayBuffer(iv) },
    wrappingKey,
    toArrayBuffer(masterKeyBytes)
  );
  return {
    saltB64,
    wrappedB64: toBase64(new Uint8Array(ciphertext)),
    ivB64: toBase64(iv),
    iterations,
  };
}

export async function unwrapMasterKey(
  wrappedB64: string,
  ivB64: string,
  saltB64: string,
  secret: string,
  iterations = PBKDF2_ITERATIONS
): Promise<Uint8Array> {
  const wrappingKey = await deriveWrappingKey(secret, saltB64, iterations);
  const plaintext = await crypto.subtle.decrypt(
    { name: 'AES-GCM', iv: toArrayBuffer(fromBase64(ivB64)) },
    wrappingKey,
    toArrayBuffer(fromBase64(wrappedB64))
  );
  return new Uint8Array(plaintext);
}

export async function importVaultKey(masterKeyBytes: Uint8Array): Promise<CryptoKey> {
  return crypto.subtle.importKey(
    'raw',
    toArrayBuffer(masterKeyBytes),
    { name: 'AES-GCM', length: 256 },
    false,
    ['encrypt', 'decrypt']
  );
}

export async function encryptVaultJson(vaultKey: CryptoKey, payload: unknown): Promise<{ ivB64: string; ciphertextB64: string }> {
  const iv = randomBytes(12);
  const encoded = new TextEncoder().encode(JSON.stringify(payload));
  const encrypted = await crypto.subtle.encrypt(
    { name: 'AES-GCM', iv: toArrayBuffer(iv) },
    vaultKey,
    toArrayBuffer(encoded)
  );
  return {
    ivB64: toBase64(iv),
    ciphertextB64: toBase64(new Uint8Array(encrypted)),
  };
}

export async function decryptVaultJson<T>(vaultKey: CryptoKey, ivB64: string, ciphertextB64: string): Promise<T> {
  const decrypted = await crypto.subtle.decrypt(
    { name: 'AES-GCM', iv: toArrayBuffer(fromBase64(ivB64)) },
    vaultKey,
    toArrayBuffer(fromBase64(ciphertextB64))
  );
  const text = new TextDecoder().decode(decrypted);
  return JSON.parse(text) as T;
}

export { PBKDF2_ITERATIONS };
