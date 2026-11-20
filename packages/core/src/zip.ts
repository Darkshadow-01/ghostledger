/**
 * Minimal store-only (uncompressed) ZIP writer.
 *
 * Dependency rationale: no approved ZIP library among AGENTS.md preferred
 * deps; store-only is deterministic, needs no new lockfile entry, and
 * screenshot PNGs barely compress — so deflate would buy almost nothing.
 * Entries are stored verbatim with a CRC32 per file, a central directory,
 * and an EOCD record, which every ZIP reader (unzip, macOS Archive
 * Utility, Windows Explorer) understands.
 */

export interface ZipEntry {
  /** PII-free path inside the archive (no leading '/', no '..'). */
  name: string;
  data: Buffer | string;
}

const CRC_TABLE = (() => {
  const table = new Uint32Array(256);
  for (let n = 0; n < 256; n++) {
    let c = n;
    for (let k = 0; k < 8; k++) {
      c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1;
    }
    table[n] = c >>> 0;
  }
  return table;
})();

function crc32(data: Buffer): number {
  let crc = 0xffffffff;
  for (const byte of data) {
    crc = CRC_TABLE[(crc ^ byte) & 0xff]! ^ (crc >>> 8);
  }
  return (crc ^ 0xffffffff) >>> 0;
}

function assertSafeName(name: string): void {
  if (name.length === 0 || name.startsWith('/') || name.split('/').includes('..')) {
    throw new Error(`Unsafe ZIP entry name rejected: ${JSON.stringify(name)}`);
  }
}

function localHeader(nameBuf: Buffer, crc: number, size: number): Buffer {
  const header = Buffer.alloc(30);
  header.writeUInt32LE(0x04034b50, 0); // local file header signature
  header.writeUInt16LE(20, 4); // version needed
  header.writeUInt16LE(0, 6); // flags
  header.writeUInt16LE(0, 8); // method: 0 = stored
  header.writeUInt16LE(0, 10); // mod time
  header.writeUInt16LE(0, 12); // mod date
  header.writeUInt32LE(crc, 14);
  header.writeUInt32LE(size, 18); // compressed
  header.writeUInt32LE(size, 22); // uncompressed
  header.writeUInt16LE(nameBuf.length, 26);
  header.writeUInt16LE(0, 28); // extra length
  return header;
}

function centralHeader(
  nameBuf: Buffer,
  crc: number,
  size: number,
  localOffset: number,
): Buffer {
  const header = Buffer.alloc(46);
  header.writeUInt32LE(0x02014b50, 0); // central directory signature
  header.writeUInt16LE(20, 4); // version made by
  header.writeUInt16LE(20, 6); // version needed
  header.writeUInt16LE(0, 8); // flags
  header.writeUInt16LE(0, 10); // method: 0 = stored
  header.writeUInt16LE(0, 12); // mod time
  header.writeUInt16LE(0, 14); // mod date
  header.writeUInt32LE(crc, 16);
  header.writeUInt32LE(size, 20);
  header.writeUInt32LE(size, 24);
  header.writeUInt16LE(nameBuf.length, 28);
  header.writeUInt16LE(0, 30); // extra length
  header.writeUInt16LE(0, 32); // comment length
  header.writeUInt16LE(0, 34); // disk number start
  header.writeUInt16LE(0, 36); // internal attributes
  header.writeUInt32LE(0, 38); // external attributes
  header.writeUInt32LE(localOffset, 42);
  return header;
}

function eocd(entryCount: number, cdSize: number, cdOffset: number): Buffer {
  const record = Buffer.alloc(22);
  record.writeUInt32LE(0x06054b50, 0); // EOCD signature
  record.writeUInt16LE(0, 4); // disk number
  record.writeUInt16LE(0, 6); // disk with CD
  record.writeUInt16LE(entryCount, 8);
  record.writeUInt16LE(entryCount, 10);
  record.writeUInt32LE(cdSize, 12);
  record.writeUInt32LE(cdOffset, 16);
  record.writeUInt16LE(0, 20); // comment length
  return record;
}

/** Builds a complete store-only ZIP archive from the given entries. */
export function createZip(entries: ZipEntry[]): Buffer {
  const parts: Buffer[] = [];
  const central: Buffer[] = [];
  let offset = 0;

  for (const entry of entries) {
    assertSafeName(entry.name);
    const data = Buffer.isBuffer(entry.data) ? entry.data : Buffer.from(entry.data, 'utf8');
    const nameBuf = Buffer.from(entry.name, 'utf8');
    const crc = crc32(data);
    const header = localHeader(nameBuf, crc, data.length);

    parts.push(header, nameBuf, data);
    // Each CD record is header + filename (the name length field points
    // past the header, so omitting it misaligns every entry after the first).
    central.push(Buffer.concat([centralHeader(nameBuf, crc, data.length, offset), nameBuf]));
    offset += header.length + nameBuf.length + data.length;
  }

  const cdBuf = Buffer.concat(central);
  parts.push(cdBuf, eocd(entries.length, cdBuf.length, offset));
  return Buffer.concat(parts);
}
