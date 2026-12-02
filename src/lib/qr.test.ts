/**
 * Phase 4 — local TOTP QR encoder.
 *
 * Expected matrices are pinned from Nayuki's `qrcodegen` (ECC level M), the
 * reference implementation this encoder was checked against. A wrong
 * Reed-Solomon, placement, format-bit or mask choice cannot pass. No network
 * and no third-party runtime is involved at render time.
 */
import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import { encodeQr, qrPathData } from './qr';

const HELLO_V1_MASK0 = [
  '111111100110101111111',
  '100000101100101000001',
  '101110100000101011101',
  '101110100011001011101',
  '101110101100101011101',
  '100000100100101000001',
  '111111101010101111111',
  '000000000011100000000',
  '101010100101000010010',
  '101001000110001100010',
  '100010111110110111111',
  '101100011110000010010',
  '101100111000111110100',
  '000000001111010000110',
  '111111100011000110111',
  '100000100111100100001',
  '101110101111001010100',
  '101110100001001110110',
  '101110101010101010101',
  '100000100011000010010',
  '111111101101101100111',
];

const TOTP_V2_MASK3 = [
  '1111111011001000101111111',
  '1000001010011000001000001',
  '1011101000110110001011101',
  '1011101010010111101011101',
  '1011101001001001101011101',
  '1000001001110000101000001',
  '1111111010101010101111111',
  '0000000011010001100000000',
  '1011011100110011101001011',
  '0100100000000010010100010',
  '0010001110111000111110000',
  '1011010100100100000001100',
  '1010001010111101011010111',
  '0101110111011111111110001',
  '0110011000110010100010110',
  '1011000111110011111110001',
  '0011011010000101111111111',
  '0000000011000110100010101',
  '1111111011101010101010111',
  '1000001010010011100010000',
  '1011101001001010111111001',
  '1011101010110101011011111',
  '1011101011010100011010110',
  '1000001000001111011010100',
  '1111111010100110011111111',
];

function rows(qr: ReturnType<typeof encodeQr>): string[] {
  return qr.modules.map((row) => row.map((m) => (m ? '1' : '0')).join(''));
}

describe('encodeQr', () => {
  it('matches the reference matrix for a version 1 payload', () => {
    const qr = encodeQr('HELLO WORLD', { version: 1, mask: 0 });
    assert.equal(qr.size, 21);
    assert.deepEqual(rows(qr), HELLO_V1_MASK0);
  });

  it('matches the reference matrix for a version 2 payload', () => {
    const qr = encodeQr('https://example.test/totp', { version: 2, mask: 3 });
    assert.equal(qr.size, 25);
    assert.deepEqual(rows(qr), TOTP_V2_MASK3);
  });

  it('picks the same optimal mask as the reference encoder', () => {
    const qr = encodeQr('https://example.test/totp');
    assert.equal(qr.version, 2);
    assert.equal(qr.mask, 2);
  });

  it('rejects a payload too large for version 10-M', () => {
    assert.throws(() => encodeQr('x'.repeat(400)), /does not fit/);
  });
});

describe('qrPathData', () => {
  it('offsets every module by a 4-module quiet zone', () => {
    const { dim, d } = qrPathData(encodeQr('HELLO WORLD', { version: 1, mask: 0 }));
    assert.equal(dim, 29);
    // Top-left finder starts at the first module after the quiet zone.
    assert.match(d, /^M4,4h1v1h-1z/);
    assert.doesNotMatch(d, /<|href|url\(/);
  });
});
