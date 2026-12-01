import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import type { AccountRecord, VaultData } from '../types/ghostledger';
import { buildStoreZip, exportVaultZipBundle, type ZipEntryInput } from './zip';

/** Independent CRC-32 (reflected, poly 0xEDB88320) — deliberately not the producer's table. */
function crc32(data: Uint8Array): number {
  let crc = 0xffffffff;
  for (const byte of data) {
    crc ^= byte;
    for (let k = 0; k < 8; k += 1) {
      crc = (crc & 1) !== 0 ? (crc >>> 1) ^ 0xedb88320 : crc >>> 1;
    }
  }
  return (crc ^ 0xffffffff) >>> 0;
}

interface ParsedEntry {
  name: string;
  crc: number;
  size: number;
  compressedSize: number;
  method: number;
  localOffset: number;
}

interface ParsedZip {
  entries: ParsedEntry[];
  eocdOffset: number;
}

/**
 * Minimal test-side ZIP reader: locate EOCD, walk the central directory, then point at
 * each local header. Anything the producer gets wrong (signatures, sizes, offsets, CRC)
 * surfaces as a mismatch here rather than as a substring check.
 */
function parseZip(zip: Uint8Array): ParsedZip {
  const buf = Buffer.from(zip);
  assert.ok(buf.length >= 22, 'ZIP must at least hold an EOCD record');

  // EOCD is at the end (comment length 0 in this producer).
  const eocdOffset = buf.length - 22;
  assert.equal(buf.readUInt32LE(eocdOffset), 0x06054b50, 'EOCD signature 0x06054b50');

  const entryCount = buf.readUInt16LE(eocdOffset + 10);
  const centralSize = buf.readUInt32LE(eocdOffset + 12);
  const centralOffset = buf.readUInt32LE(eocdOffset + 16);

  assert.equal(
    centralOffset + centralSize,
    eocdOffset,
    'central directory must end exactly where the EOCD starts'
  );

  const entries: ParsedEntry[] = [];
  let cursor = centralOffset;
  for (let i = 0; i < entryCount; i += 1) {
    assert.equal(buf.readUInt32LE(cursor), 0x02014b50, `central header ${i}: 0x02014b50`);
    const method = buf.readUInt16LE(cursor + 10);
    const crc = buf.readUInt32LE(cursor + 16);
    const compressedSize = buf.readUInt32LE(cursor + 20);
    const size = buf.readUInt32LE(cursor + 24);
    const nameLen = buf.readUInt16LE(cursor + 28);
    const extraLen = buf.readUInt16LE(cursor + 30);
    const commentLen = buf.readUInt16LE(cursor + 32);
    const localOffset = buf.readUInt32LE(cursor + 42);
    const name = buf.subarray(cursor + 46, cursor + 46 + nameLen).toString('utf8');
    entries.push({ name, crc, size, compressedSize, method, localOffset });
    cursor += 46 + nameLen + extraLen + commentLen;
  }
  assert.equal(cursor, centralOffset + centralSize, 'central directory walk must consume it all');

  return { entries, eocdOffset };
}

function readPayload(zip: Uint8Array, entry: ParsedEntry): Buffer {
  const buf = Buffer.from(zip);
  const off = entry.localOffset;
  assert.equal(buf.readUInt32LE(off), 0x04034b50, `local header of ${entry.name}: 0x04034b50`);
  const nameLen = buf.readUInt16LE(off + 26);
  const extraLen = buf.readUInt16LE(off + 28);
  const dataStart = off + 30 + nameLen + extraLen;
  return buf.subarray(dataStart, dataStart + entry.size);
}

describe('buildStoreZip round-trip', () => {
  const inputs: ZipEntryInput[] = [
    { name: 'manifest.json', data: Buffer.from('{"schema_version":5}', 'utf8') },
    { name: 'evidence/one.png', data: Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x00, 0xff]) },
    { name: 'nested/dir/file.txt', data: Buffer.from('hello, dossier', 'utf8') },
    { name: 'empty.bin', data: new Uint8Array(0) },
  ];

  it('stores every payload byte-for-byte with a matching CRC-32 in all three records', () => {
    const zip = buildStoreZip(inputs);
    const { entries, eocdOffset } = parseZip(zip);
    const buf = Buffer.from(zip);

    assert.equal(entries.length, inputs.length);
    assert.equal(buf.readUInt16LE(eocdOffset + 8), inputs.length, 'EOCD entry count');
    assert.equal(buf.readUInt16LE(eocdOffset + 10), inputs.length, 'EOCD entry count (cd)');

    for (let i = 0; i < inputs.length; i += 1) {
      const input = inputs[i];
      const entry = entries[i];
      assert.equal(entry.name, input.name, `entry ${i} name`);
      assert.equal(entry.method, 0, `${input.name}: store (no compression) only`);

      const payload = readPayload(zip, entry);
      assert.equal(Buffer.compare(payload, Buffer.from(input.data)), 0, `${input.name} payload`);
      assert.equal(entry.size, input.data.length, `${input.name} size`);
      assert.equal(entry.compressedSize, input.data.length, `${input.name} stored size`);

      const expected = crc32(input.data);
      assert.equal(entry.crc, expected, `${input.name}: central CRC-32`);

      // Local header CRC (offset 14) must equal the central one.
      const localCrc = buf.readUInt32LE(entry.localOffset + 14);
      assert.equal(localCrc, expected, `${input.name}: local CRC-32`);
      assert.equal(
        buf.readUInt32LE(entry.localOffset + 18),
        entry.size,
        `${input.name}: local uncompressed size`
      );
      assert.equal(
        buf.readUInt32LE(entry.localOffset + 22),
        entry.size,
        `${input.name}: local compressed size`
      );
    }
  });

});

describe('exportVaultZipBundle entry-name hygiene (producer-side ZIP-slip)', () => {
  const account: AccountRecord = {
    schema_version: 5,
    email: 'ada@example.test',
    created_at: 1_700_000_000_000,
    password_salt_b64: 'c2FsdA==',
    password_wrapped_master_b64: 'd3JhcA==',
    password_wrap_iv_b64: 'aXY=',
    recovery_salt_b64: 'c2FsdA==',
    recovery_wrapped_master_b64: 'd3JhcA==',
    recovery_wrap_iv_b64: 'aXY=',
    recovery_key_rotated_at: 1_700_000_000_000,
    iterations: 600_000,
  };

  const vault: VaultData = {
    schema_version: 5,
    created_at: 1_700_000_000_000,
    profile: {
      first_name: 'Ada',
      last_name: 'Lovelace',
      email: 'ada@example.test',
      phone: '',
      city: 'London',
      state: 'LDN',
      street_address: '',
      zip_code: '',
      birth_year: '',
      broker_profile_urls: {},
      updated_at: 1_700_000_000_000,
    },
    records: {
      'broker-alpha': {
        broker_id: 'broker-alpha',
        state: 'confirmed_removed',
        profile_url: 'https://alpha.test/profile/ada',
        submitted_at: 1_700_000_000_000,
        confirmed_at: 1_700_086_400_000,
        recheck_due: null,
        last_checked_at: 1_700_086_400_000,
        updated_at: 1_700_086_400_000,
        evidence: [
          {
            id: '11111111-2222-3333-4444-555555555555',
            broker_id: 'broker-alpha',
            kind: 'after_submit',
            origin: 'uploaded_screenshot',
            file_name: 'screenshot of listing (1).png',
            mime_type: 'image/png',
            data_url: 'data:image/png;base64,iVBORw0KGgo=',
            sha256: 'a'.repeat(64),
            taken_at: 1_700_086_400_000,
            note: 'post-submit capture',
          },
        ],
      },
    },
    audit_log: [],
  };

  const zip = exportVaultZipBundle(vault, account);
  const { entries } = parseZip(zip);

  it('produces the expected top-level documents', () => {
    const names = entries.map((e) => e.name);
    assert.deepEqual(names.slice(0, 3), ['manifest.json', 'ledger.json', 'profile.json']);
    assert.equal(names.includes('evidence/11111111-2222-3333-4444-555555555555.png'), true);
  });

  it('emits no traversal, absolute, or backslash paths', () => {
    assert.ok(entries.length > 0, 'bundle must not be empty');
    for (const entry of entries) {
      const name = entry.name;
      assert.equal(name.includes('..'), false, `".." in ${name}`);
      assert.equal(name.startsWith('/'), false, `absolute path ${name}`);
      assert.equal(name.includes('\\'), false, `backslash in ${name}`);
      assert.equal(name.includes('\0'), false, `NUL byte in ${name}`);
      assert.equal(/^[A-Za-z]:/.test(name), false, `drive-letter path ${name}`);
      assert.equal(name.length <= 255, true, `name too long: ${name}`);
      for (const segment of name.split('/')) {
        assert.notEqual(segment, '..', `path escape via ${name}`);
      }
    }
  });

  it('writes evidence bytes it can verify independently', () => {
    const evidence = entries.find((e) => e.name.endsWith('.png'))!;
    assert.ok(evidence, 'evidence entry present');
    const payload = readPayload(zip, evidence);
    // dataUrlToBytes decodes base64 body of the data URL.
    const expected = Buffer.from('iVBORw0KGgo=', 'base64');
    assert.equal(Buffer.compare(payload, expected), 0, 'evidence payload round-trips');
    assert.equal(evidence.crc, crc32(expected), 'evidence CRC-32 matches');
  });
});

describe('exportVaultZipBundle carries custom brokers', () => {
  const account: AccountRecord = {
    schema_version: 5,
    email: 'ada@example.test',
    created_at: 1_700_000_000_000,
    password_salt_b64: 'c2FsdA==',
    password_wrapped_master_b64: 'd3JhcA==',
    password_wrap_iv_b64: 'aXY=',
    recovery_salt_b64: 'c2FsdA==',
    recovery_wrapped_master_b64: 'd3JhcA==',
    recovery_wrap_iv_b64: 'aXY=',
    recovery_key_rotated_at: 1_700_000_000_000,
    iterations: 600_000,
  };

  const customBroker = {
    id: 'custom-acme-removal',
    name: 'Acme Removal',
    domain: 'acme.example',
    opt_out_url: 'https://acme.example/opt-out',
    jurisdiction: 'gdpr' as const,
    recheck_days: 45,
    created_at: 1_700_000_000_000,
  };

  const vault: VaultData = {
    schema_version: 5,
    created_at: 1_700_000_000_000,
    profile: null,
    custom_brokers: [customBroker],
    records: {
      'custom-acme-removal': {
        broker_id: 'custom-acme-removal',
        state: 'submitted',
        profile_url: 'https://acme.example/p/ada',
        submitted_at: 1_700_000_000_000,
        confirmed_at: null,
        recheck_due: 1_700_086_400_000,
        last_checked_at: 1_700_000_000_000,
        updated_at: 1_700_000_000_000,
        evidence: [],
      },
    },
    audit_log: [],
  };

  const zip = exportVaultZipBundle(vault, account);
  const { entries } = parseZip(zip);
  const ledger = entries.find((e) => e.name === 'ledger.json');
  it('exports the custom broker definitions in ledger.json', () => {
    assert.ok(ledger, 'ledger.json must be present');
    const payload = JSON.parse(readPayload(zip, ledger).toString('utf8')) as {
      custom_brokers?: unknown[];
      records: Array<{ broker_id: string }>;
    };
    assert.deepEqual(payload.custom_brokers, [customBroker], 'definitions must survive the archive');
    assert.ok(
      payload.records.some((r) => r.broker_id === 'custom-acme-removal'),
      'the custom broker record must be exported alongside the definitions'
    );
  });

  it('still exports a legacy vault that has no custom_brokers key', () => {
    const legacy: VaultData = {
      schema_version: 5,
      created_at: 1_700_000_000_000,
      profile: null,
      records: {},
      audit_log: [],
    };
    const legacyZip = exportVaultZipBundle(legacy, account);
    const { entries: legacyEntries } = parseZip(legacyZip);
    const legacyLedger = legacyEntries.find((e) => e.name === 'ledger.json')!;
    const payload = JSON.parse(readPayload(legacyZip, legacyLedger).toString('utf8')) as {
      custom_brokers?: unknown[];
    };
    assert.deepEqual(payload.custom_brokers, [], 'absent key must export as an empty list');
  });
});
