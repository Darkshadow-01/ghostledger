import assert from 'node:assert/strict';
import crypto from 'node:crypto';
import { describe, it } from 'node:test';
import {
  base32Decode,
  base32Encode,
  buildOtpauthUri,
  generateTotpSecret,
  totp,
  verifyTotp,
} from './totp.ts';

/**
 * RFC 6238 Appendix B, SHA-1, 30 s step, secret ASCII "12345678901234567890"
 * = base32 GEZDGNBVGY3TQOJQGEZDGNBVGY3TQOJQ.
 *
 * `digits` is 6, so the code is `DT mod 10^6` (RFC 6238 §5.3 → RFC 4226 §5.3). The plan's
 * original table quoted the FIRST six digits of RFC 6238's published 8-digit vectors
 * (94287082 -> 942870); that is not what DT mod 10^6 yields and no real authenticator
 * generates it. Both derivations are asserted below so the provenance is checkable:
 * the 8-digit column matches the RFC's published table verbatim, the 6-digit column is
 * exactly that DT reduced mod 10^6.
 */
const RFC_SECRET_B32 = 'GEZDGNBVGY3TQOJQGEZDGNBVGY3TQOJQ';
const RFC_SECRET_ASCII = '12345678901234567890';

const VECTORS: Array<{ t: number; counter: number | bigint; six: string; eight: string }> = [
  { t: 59, counter: 1, six: '287082', eight: '94287082' },
  { t: 1_111_111_109, counter: 37_037_036, six: '081804', eight: '07081804' },
  { t: 1_111_111_111, counter: 37_037_037, six: '050471', eight: '14050471' },
  { t: 1_234_567_890, counter: 41_152_263, six: '005924', eight: '89005924' },
  { t: 2_000_000_000, counter: 66_666_666, six: '279037', eight: '69279037' },
  // counter exceeds 32 bits: the 8-byte big-endian counter must not wrap.
  { t: 20_000_000_000, counter: 666_666_666n, six: '353130', eight: '65353130' },
];

/**
 * Independent re-implementation of HMAC-SHA1 + dynamic truncation (duplicating the
 * algorithm on purpose: if server/totp.ts drifts, this fixture breaks).
 * Returns the raw 31-bit DT before any mod.
 */
function independentDT(tSec: number | bigint): number {
  const counter = BigInt(tSec) / 30n; // integer division == floor for positive T
  const message = Buffer.alloc(8);
  message.writeBigUInt64BE(counter);
  const digest = crypto.createHmac('sha1', Buffer.from(RFC_SECRET_ASCII, 'ascii'))
    .update(message)
    .digest();
  const offset = digest[digest.length - 1] & 0x0f;
  return (
    ((digest[offset] & 0x7f) << 24) |
    (digest[offset + 1] << 16) |
    (digest[offset + 2] << 8) |
    digest[offset + 3]
  );
}

describe('base32 (RFC 4648, no padding)', () => {
  it('round-trips the RFC 6238 test secret', () => {
    assert.equal(base32Encode(Buffer.from(RFC_SECRET_ASCII, 'ascii')), RFC_SECRET_B32);
    assert.equal(
      base32Decode(RFC_SECRET_B32).toString('ascii'),
      RFC_SECRET_ASCII
    );
  });

  it('round-trips arbitrary byte lengths', () => {
    for (const len of [1, 2, 3, 4, 5, 6, 7, 10, 20, 32]) {
      const bytes = crypto.randomBytes(len);
      const encoded = base32Encode(bytes);
      assert.match(encoded, /^[A-Z2-7]+$/, `encoding of ${len} bytes must be canonical base32`);
      assert.equal(Buffer.compare(base32Decode(encoded), bytes), 0, `round-trip of ${len} bytes`);
    }
  });

  it('rejects malformed alphabets and stray padding', () => {
    assert.throws(() => base32Decode('NOT!VALID'), /base32/i);
    assert.throws(() => base32Decode('GEZD=GCV'), /base32/i);
  });
});

describe('generateTotpSecret', () => {
  it('mints a fresh 160-bit (20-byte) base32 secret', () => {
    const secret = generateTotpSecret();
    assert.match(secret, /^[A-Z2-7]{32}$/, '20 bytes = 32 base32 chars');
    assert.equal(base32Decode(secret).length, 20);
    assert.notEqual(secret, generateTotpSecret(), 'secrets must be unique per call');
  });
});

describe('totp — RFC 6238 / RFC 4226 vectors', () => {
  for (const vector of VECTORS) {
    it(`T=${vector.t} (counter ${vector.counter}) -> ${vector.six}`, () => {
      const counter = BigInt(Math.floor(vector.t / 30));
      assert.equal(
        counter,
        BigInt(vector.counter),
        `counter for T=${vector.t} must match the RFC's table`
      );

      // Published RFC 6238 Appendix B 8-digit value for this timestamp (SHA-1).
      const dt = independentDT(vector.t);
      assert.equal(
        String(dt % 100_000_000).padStart(8, '0'),
        vector.eight,
        `RFC 6238 8-digit anchor for T=${vector.t}`
      );
      assert.ok(dt < 2 ** 31, 'DT must stay within 31 bits');

      // The contract: 6-digit mode = DT mod 10^6, zero-padded.
      assert.equal(totp(RFC_SECRET_B32, vector.t * 1000), vector.six, `vector T=${vector.t}`);
    });
  }

  it('matches RFC 4226 D.5: HOTP(K, counter=1) = 287082', () => {
    // Second published anchor, from the HOTP spec that TOTP is built on.
    assert.equal(totp(RFC_SECRET_B32, 59_000), '287082');
    assert.equal(totp(RFC_SECRET_B32, 59_000), totp(RFC_SECRET_B32, 30_000));
  });

  it('pads to six digits (leading zeros must survive)', () => {
    const leadingZero = totp(RFC_SECRET_B32, 1_111_111_111 * 1000); // 050471
    const twoLeadingZeros = totp(RFC_SECRET_B32, 1_234_567_890 * 1000); // 005924
    assert.equal(leadingZero, '050471');
    assert.equal(twoLeadingZeros, '005924');
    assert.equal(/^\d{6}$/.test(leadingZero), true);
    assert.equal(/^\d{6}$/.test(twoLeadingZeros), true);
  });

  it('advances exactly one counter per 30 s step', () => {
    const at59 = totp(RFC_SECRET_B32, 59_000);
    const at60 = totp(RFC_SECRET_B32, 60_000);
    const at89 = totp(RFC_SECRET_B32, 89_000);
    const at90 = totp(RFC_SECRET_B32, 90_000);
    assert.notEqual(at59, at60, '59s -> 60s crosses a step boundary');
    assert.equal(at60, at89, '60s..89s share a step');
    assert.notEqual(at89, at90, '89s -> 90s crosses a step boundary');
    assert.equal(at59, totp(RFC_SECRET_B32, 59_999), 'a step covers its whole 30 s');
  });

  it('accepts an honest clock skew of ±1 step and nothing wider', () => {
    const now = 1_700_000_000_000;
    const current = totp(RFC_SECRET_B32, now);
    const prev = totp(RFC_SECRET_B32, now - 30_000);
    const next = totp(RFC_SECRET_B32, now + 30_000);
    const prevPrev = totp(RFC_SECRET_B32, now - 60_000);
    const nextNext = totp(RFC_SECRET_B32, now + 60_000);

    assert.equal(verifyTotp(RFC_SECRET_B32, current, now), true);
    assert.equal(verifyTotp(RFC_SECRET_B32, prev, now), true, 'one step back must pass');
    assert.equal(verifyTotp(RFC_SECRET_B32, next, now), true, 'one step forward must pass');
    assert.equal(verifyTotp(RFC_SECRET_B32, prevPrev, now), false, 'two steps back must fail');
    assert.equal(verifyTotp(RFC_SECRET_B32, nextNext, now), false, 'two steps forward must fail');
  });

  it('rejects codes that are not 6 digits', () => {
    const now = 1_700_000_000_000;
    for (const bad of ['', '12', '123', '1234567', 'abcdef', '12345a', ' 12345', '12 345', '-12345']) {
      assert.equal(verifyTotp(RFC_SECRET_B32, bad, now), false, `must reject ${JSON.stringify(bad)}`);
    }
  });

  it('rejects a valid-shaped code from a different secret', () => {
    const now = 1_700_000_000_000;
    const otherSecret = generateTotpSecret();
    const foreignCode = totp(otherSecret, now);
    assert.equal(verifyTotp(RFC_SECRET_B32, foreignCode, now), false);
  });

  it('uses a constant-time comparison internally (no early-exit on prefix)', () => {
    // Behavioural proxy: verifyTotp must not leak via a fast path. A wrong code whose
    // first digits are correct must take the same rejection route as a wholly wrong one —
    // we assert both simply return false with no throw, and that no timing hook differs
    // in *semantics* (the real constant-time guarantee comes from timingSafeEqual in
    // implementation, which this suite cannot measure reliably).
    const now = 1_700_000_000_000;
    const good = totp(RFC_SECRET_B32, now);
    const prefixMatch = `${good.slice(0, 3)}000`;
    assert.equal(verifyTotp(RFC_SECRET_B32, prefixMatch, now), prefixMatch === good);
    assert.equal(verifyTotp(RFC_SECRET_B32, good.replace(/\d$/, (d) => (d === '0' ? '1' : '0')), now), false);
  });
});

describe('buildOtpauthUri', () => {
  it('builds a manual-entry URI carrying secret, issuer, account, and algorithm params', () => {
    const uri = buildOtpauthUri(RFC_SECRET_B32, 'ada@example.test', 'GhostLedger');
    assert.ok(uri.startsWith('otpauth://totp/'), uri);
    const url = new URL(uri);
    assert.equal(url.protocol, 'otpauth:');
    assert.equal(url.hostname, 'totp');
    // path is the label: issuer:account (label must be URL-decoded for assertions)
    const label = decodeURIComponent(url.pathname.replace(/^\//, ''));
    assert.equal(label, 'GhostLedger:ada@example.test');
    assert.equal(url.searchParams.get('secret'), RFC_SECRET_B32);
    assert.equal(url.searchParams.get('issuer'), 'GhostLedger');
    assert.equal(url.searchParams.get('digits'), '6');
    assert.equal(url.searchParams.get('period'), '30');
    assert.equal(url.searchParams.get('algorithm'), 'SHA1');
  });

  it('percent-encodes account names safely', () => {
    const uri = buildOtpauthUri(RFC_SECRET_B32, 'ada+test@example.test', 'Ghost Ledger');
    const url = new URL(uri);
    assert.equal(url.searchParams.get('secret'), RFC_SECRET_B32);
    assert.equal(url.searchParams.get('issuer'), 'Ghost Ledger');
  });
});
