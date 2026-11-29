import crypto from 'node:crypto';

/**
 * RFC 6238 TOTP (SHA-1, 6 digits, 30 s step) on top of Node's crypto — no dependency.
 * Justification for hand-rolling: the surface is fixed and tiny (base32, HMAC-SHA1,
 * dynamic truncation) and GhostLedger ships zero crypto libraries beyond Node built-ins.
 * If this file ever needs URI/QR/provisioning extras, switch to `otpauth` instead.
 */

const ALPHABET = 'ABCDEFGHIJKLMNOPQRSTUVWXYZ234567'; // RFC 4648, no padding
const STEP_SECONDS = 30;
const DIGITS = 1_000_000;

export function base32Encode(bytes: Uint8Array): string {
  let bits = 0;
  let value = 0;
  let out = '';
  for (const byte of bytes) {
    value = (value << 8) | byte;
    bits += 8;
    while (bits >= 5) {
      out += ALPHABET[(value >>> (bits - 5)) & 31];
      bits -= 5;
    }
  }
  if (bits > 0) out += ALPHABET[(value << (5 - bits)) & 31];
  return out;
}

export function base32Decode(input: string): Buffer {
  const clean = input.trim().replace(/=+$/, '').toUpperCase();
  let bits = 0;
  let value = 0;
  const out: number[] = [];
  for (const char of clean) {
    const index = ALPHABET.indexOf(char);
    if (index === -1) throw new Error(`Invalid base32 character ${JSON.stringify(char)}`);
    value = (value << 5) | index;
    bits += 5;
    if (bits >= 8) {
      out.push((value >>> (bits - 8)) & 0xff);
      bits -= 8;
    }
  }
  return Buffer.from(out);
}

/** 160-bit secret, the RFC 4648 recommendation for HMAC-SHA1. */
export function generateTotpSecret(): string {
  return base32Encode(crypto.randomBytes(20));
}

function codeFor(secret: Buffer, counter: number): string {
  const message = Buffer.alloc(8);
  message.writeBigUInt64BE(BigInt(counter)); // 8-byte big-endian: counters past 2^32 must not wrap
  const digest = crypto.createHmac('sha1', secret).update(message).digest();
  const offset = digest[digest.length - 1] & 0x0f;
  const binary =
    ((digest[offset] & 0x7f) << 24) |
    (digest[offset + 1] << 16) |
    (digest[offset + 2] << 8) |
    digest[offset + 3];
  return String(binary % DIGITS).padStart(6, '0');
}

/** Current code for `timestampMs`, zero-padded to six digits. */
export function totp(secretBase32: string, timestampMs: number, stepSeconds = STEP_SECONDS): string {
  const counter = Math.floor(timestampMs / 1000 / stepSeconds);
  return codeFor(base32Decode(secretBase32), counter);
}

/**
 * Verify a submitted code against `now` within ±`window` steps. Compares every candidate
 * with timingSafeEqual and never exits the loop early, so a partial prefix match leaks
 * nothing beyond the format check below.
 */
export function verifyTotp(
  secretBase32: string,
  code: string,
  now = Date.now(),
  window = 1
): boolean {
  if (!/^\d{6}$/.test(code)) return false;
  const secret = base32Decode(secretBase32);
  const counter = Math.floor(now / 1000 / STEP_SECONDS);
  const submitted = Buffer.from(code, 'ascii');
  let valid = 0;
  for (let offset = -window; offset <= window; offset += 1) {
    valid |= crypto.timingSafeEqual(Buffer.from(codeFor(secret, counter + offset), 'ascii'), submitted)
      ? 1
      : 0;
  }
  return valid === 1;
}

/** Manual-entry URI (D3: copyable text, no QR renderer, no third-party service). */
export function buildOtpauthUri(secret: string, account: string, issuer: string): string {
  const label = encodeURIComponent(`${issuer}:${account}`);
  const params = new URLSearchParams({
    secret,
    issuer,
    algorithm: 'SHA1',
    digits: '6',
    period: String(STEP_SECONDS),
  });
  return `otpauth://totp/${label}?${params.toString()}`;
}
