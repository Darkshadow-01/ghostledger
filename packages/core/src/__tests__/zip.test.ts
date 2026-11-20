import { describe, it, expect } from 'vitest';
import { createZip, type ZipEntry } from '../zip.js';
import { readZip, refCrc32 } from './helpers/zip-reader.js';

describe('createZip (store-only ZIP writer)', () => {
  it('reference CRC32 matches the IEEE standard vector', () => {
    expect(refCrc32(Buffer.from('123456789'))).toBe(0xcbf43926);
  });

  it('round-trips text and binary entries byte-for-byte', () => {
    const png = Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, 0x00, 0xff, 0x7f]);
    const entries: ZipEntry[] = [
      { name: 'manifest.json', data: '{"format":"ghostledger-export"}' },
      { name: 'evidence/0b9e2f6c-1111-4222-8333-444455556666.png', data: png },
    ];

    const parsed = readZip(createZip(entries));

    expect(parsed.map((e) => e.name)).toEqual([
      'manifest.json',
      'evidence/0b9e2f6c-1111-4222-8333-444455556666.png',
    ]);
    expect(parsed[0]!.data.toString('utf8')).toBe('{"format":"ghostledger-export"}');
    expect(parsed[1]!.data.equals(png)).toBe(true);
  });

  it('writes store-only entries with CRC32 matching the independent reference', () => {
    const entries: ZipEntry[] = [
      { name: 'a.json', data: Buffer.from('hello world') },
      { name: 'b.json', data: Buffer.alloc(64, 0x42) },
    ];

    const parsed = readZip(createZip(entries));

    for (const e of parsed) {
      expect(e.method).toBe(0); // 0 = stored, no compression
      expect(e.crc32).toBe(refCrc32(e.data));
    }
  });

  it('declares the exact entry count in the EOCD', () => {
    const entries: ZipEntry[] = ['1', '2', '3'].map((n) => ({
      name: `${n}.json`,
      data: n,
    }));
    const zip = createZip(entries);
    const eocdOffset = zip.length - 22;
    expect(zip.readUInt32LE(eocdOffset)).toBe(0x06054b50);
    expect(zip.readUInt16LE(eocdOffset + 10)).toBe(3);
    expect(readZip(zip)).toHaveLength(3);
  });

  it('preserves nested PII-free paths verbatim', () => {
    const parsed = readZip(
      createZip([{ name: 'evidence/deadbeef-after_submit.png', data: 'x' }]),
    );
    expect(parsed[0]!.name).toBe('evidence/deadbeef-after_submit.png');
  });

  it('rejects unsafe entry names (absolute or traversal)', () => {
    expect(() => createZip([{ name: '/etc/passwd', data: 'x' }])).toThrow();
    expect(() => createZip([{ name: '../escape.json', data: 'x' }])).toThrow();
    expect(() => createZip([{ name: '', data: 'x' }])).toThrow();
  });
});
