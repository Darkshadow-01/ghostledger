import { expect } from 'vitest';

/** Independent bitwise CRC32 (no shared table with the implementation). */
export function refCrc32(data: Buffer): number {
  let crc = 0xffffffff;
  for (const byte of data) {
    crc ^= byte;
    for (let i = 0; i < 8; i++) {
      crc = (crc >>> 1) ^ (crc & 1 ? 0xedb88320 : 0);
    }
  }
  return (crc ^ 0xffffffff) >>> 0;
}

export interface ParsedEntry {
  name: string;
  data: Buffer;
  crc32: number;
  method: number;
}

/** Minimal store-only ZIP reader: EOCD -> central directory -> local entries. */
export function readZip(buf: Buffer): ParsedEntry[] {
  let eocd = -1;
  for (let i = buf.length - 22; i >= 0; i--) {
    if (buf.readUInt32LE(i) === 0x06054b50) {
      eocd = i;
      break;
    }
  }
  expect(eocd).toBeGreaterThanOrEqual(0);
  const total = buf.readUInt16LE(eocd + 10);
  const cdSize = buf.readUInt32LE(eocd + 12);
  const cdOffset = buf.readUInt32LE(eocd + 16);
  expect(buf.readUInt16LE(eocd + 20)).toBe(0); // no archive comment
  expect(cdOffset + cdSize).toBe(eocd); // CD immediately precedes EOCD

  const entries: ParsedEntry[] = [];
  let p = cdOffset;
  for (let n = 0; n < total; n++) {
    expect(buf.readUInt32LE(p)).toBe(0x02014b50); // central dir signature
    const method = buf.readUInt16LE(p + 10);
    const crc = buf.readUInt32LE(p + 16);
    const compSize = buf.readUInt32LE(p + 20);
    const uncompSize = buf.readUInt32LE(p + 24);
    const nameLen = buf.readUInt16LE(p + 28);
    const extraLen = buf.readUInt16LE(p + 30);
    const commentLen = buf.readUInt16LE(p + 32);
    const localOffset = buf.readUInt32LE(p + 42);
    const name = buf.subarray(p + 46, p + 46 + nameLen).toString('utf8');

    expect(buf.readUInt32LE(localOffset)).toBe(0x04034b50); // local header signature
    const lNameLen = buf.readUInt16LE(localOffset + 26);
    const lExtraLen = buf.readUInt16LE(localOffset + 28);
    const dataStart = localOffset + 30 + lNameLen + lExtraLen;
    const data = buf.subarray(dataStart, dataStart + compSize);
    expect(uncompSize).toBe(compSize); // store-only: sizes equal

    entries.push({ name, data: Buffer.from(data), crc32: crc, method });
    p += 46 + nameLen + extraLen + commentLen;
  }
  return entries;
}
