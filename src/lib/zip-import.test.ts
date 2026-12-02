/**
 * Stage 2.7 Wave A — restore-side ZIP reader (written failing-first).
 *
 * The exporter in zip.ts is trusted; this file exercises the untrusted path:
 * a hostile or corrupted archive must be rejected before it can touch the
 * session. Independent re-statements (CRC reader, hash-chain fixture) are
 * deliberate: if the production code drifts, these fixtures stop verifying.
 */
import assert from 'node:assert/strict';
import { afterEach, beforeEach, describe, it } from 'node:test';
import type {
  AccountRecord,
  AuditEntry,
  EvidenceItem,
  UserProfile,
  VaultData,
} from '../types/ghostledger';
import { buildStoreZip, exportVaultZipBundle, type ZipEntryInput } from './zip';
import { decryptGlvault, exportVaultGlvault } from './glvault';
import { parseRestoreArchive } from './zip-import';
import { restoreVaultFromZip, verifyLedgerChain, type UnlockedSession } from './account-vault';
import {
  dataUrlSha256Hex,
  decryptVaultJson,
  importVaultKey,
  randomBytes,
  sha256Hex,
  wrapMasterKey,
} from './crypto';
import { nextRecheckAt } from './state-machine';
import { setCsrfToken } from './api-client';
import { createDefaultExposureState } from './exposure';

const T0 = 1_700_000_000_000;
const PASSWORD = 'restore-test-pass';

const account: AccountRecord = {
  schema_version: 5,
  email: 'ada@example.test',
  created_at: T0,
  password_salt_b64: 'c2FsdA==',
  password_wrapped_master_b64: 'd3JhcA==',
  password_wrap_iv_b64: 'aXY=',
  recovery_salt_b64: 'c2FsdA==',
  recovery_wrapped_master_b64: 'd3JhcA==',
  recovery_wrap_iv_b64: 'aXY=',
  recovery_key_rotated_at: T0,
  iterations: 600_000,
};

const profile: UserProfile = {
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
  updated_at: T0,
};

const PNG_ID = '11111111-2222-3333-4444-555555555555';
const JPG_ID = 'aaaaaaaa-bbbb-cccc-dddd-eeeeeeeeeeee';
const PNG_DATA_URL = 'data:image/png;base64,iVBORw0KGgo=';
const JPG_BYTES = new TextEncoder().encode('jpeg-fixture-bytes!');
const JPG_DATA_URL = `data:image/jpeg;base64,${Buffer.from(JPG_BYTES).toString('base64')}`;
const TXT_ID = '99999999-8888-7777-6666-555555555555';
const TXT_BYTES = new TextEncoder().encode('We have removed your record.');
const TXT_DATA_URL = `data:text/plain;base64,${Buffer.from(TXT_BYTES).toString('base64')}`;

/** Independent re-statement of the v6 audit pre-image (mirrors ledger-chain.test.ts). */
async function fixtureHash(entry: Omit<AuditEntry, 'entry_hash'>): Promise<string> {
  const canonical = [
    entry.prev_hash,
    String(entry.seq),
    String(entry.timestamp),
    entry.action,
    entry.broker_id ?? '-',
    entry.from_state ?? '-',
    entry.to_state ?? '-',
    entry.summary,
    entry.id,
  ].join('|');
  return sha256Hex(canonical);
}

/** The pre-v6 pre-image: identical, but without `entry.id`. */
async function fixtureHashV5(entry: Omit<AuditEntry, 'entry_hash'>): Promise<string> {
  const canonical = [
    entry.prev_hash,
    String(entry.seq),
    String(entry.timestamp),
    entry.action,
    entry.broker_id ?? '-',
    entry.from_state ?? '-',
    entry.to_state ?? '-',
    entry.summary,
  ].join('|');
  return sha256Hex(canonical);
}

async function buildChain(
  count: number,
  hash: (entry: Omit<AuditEntry, 'entry_hash'>) => Promise<string> = fixtureHash
): Promise<AuditEntry[]> {
  const entries: AuditEntry[] = [];
  let prev = '0'.repeat(64);
  for (let i = 1; i <= count; i += 1) {
    const partial: Omit<AuditEntry, 'entry_hash'> = {
      seq: i,
      id: `entry-${i}-0000`,
      timestamp: T0 + i * 1000,
      action: i === 1 ? 'vault_created' : 'state_transition',
      broker_id: i === 1 ? null : 'broker-alpha',
      from_state: i === 1 ? null : 'submitted',
      to_state: i === 1 ? null : 'confirmed_removed',
      summary: i === 1 ? 'Vault created' : `Broker ${i} confirmed removed`,
      prev_hash: prev,
    };
    const entry_hash = await hash(partial);
    entries.push({ ...partial, entry_hash });
    prev = entry_hash;
  }
  return entries;
}

async function fixtureVault(opts: { corruptEvidenceSha?: boolean } = {}): Promise<VaultData> {
  const pngSha = opts.corruptEvidenceSha ? 'a'.repeat(64) : await dataUrlSha256Hex(PNG_DATA_URL);
  const evidencePng: EvidenceItem = {
    id: PNG_ID,
    broker_id: 'broker-alpha',
    kind: 'after_submit',
    origin: 'uploaded_screenshot',
    file_name: 'listing (1).png',
    mime_type: 'image/png',
    data_url: PNG_DATA_URL,
    sha256: pngSha,
    taken_at: T0 + 1000,
    note: 'post-submit capture',
  };
  const evidenceTxt: EvidenceItem = {
    id: TXT_ID,
    broker_id: 'broker-alpha',
    kind: 'broker_reply',
    origin: 'self_attested_receipt',
    file_name: 'reply.txt',
    mime_type: 'text/plain',
    data_url: TXT_DATA_URL,
    sha256: await dataUrlSha256Hex(TXT_DATA_URL),
    taken_at: T0 + 3000,
    note: 'pasted broker reply',
  };
  const evidenceJpg: EvidenceItem = {
    id: JPG_ID,
    broker_id: 'broker-alpha',
    kind: 'recheck',
    origin: 'extension_capture',
    file_name: 'recheck.jpg',
    mime_type: 'image/jpeg',
    data_url: JPG_DATA_URL,
    sha256: await dataUrlSha256Hex(JPG_DATA_URL),
    taken_at: T0 + 2000,
    note: '',
  };
  return {
    schema_version: 6,
    created_at: T0,
    profile,
    records: {
      'broker-alpha': {
        broker_id: 'broker-alpha',
        state: 'confirmed_removed',
        profile_url: 'https://alpha.test/profile/ada',
        submitted_at: T0,
        confirmed_at: T0 + 86_400_000,
        recheck_due: T0 + 604_800_000,
        last_checked_at: T0 + 86_400_000,
        updated_at: T0 + 86_400_000,
        evidence: [evidencePng, evidenceJpg, evidenceTxt],
      },
      'broker-beta': {
        broker_id: 'broker-beta',
        state: 'reappeared',
        profile_url: '',
        submitted_at: null,
        confirmed_at: null,
        recheck_due: T0 + 86_400_000,
        last_checked_at: T0,
        updated_at: T0,
        evidence: [],
      },
      'custom-acme-removal': {
        broker_id: 'custom-acme-removal',
        state: 'submitted',
        profile_url: 'https://acme.example/p/ada',
        submitted_at: T0,
        confirmed_at: null,
        recheck_due: T0 + 3_888_000_000,
        last_checked_at: T0,
        updated_at: T0,
        evidence: [],
      },
    },
    custom_brokers: [
      {
        id: 'custom-acme-removal',
        name: 'Acme Removal',
        domain: 'acme.example',
        opt_out_url: 'https://acme.example/opt-out',
        jurisdiction: 'gdpr',
        recheck_days: 45,
        created_at: T0,
      },
    ],
    audit_log: await buildChain(3),
  };
}

// --- minimal test-side ZIP surgery ----------------------------------------------------------

interface ParsedEntry {
  name: string;
  crc: number;
  size: number;
  method: number;
  localOffset: number;
  centralPos: number;
}

/** Central-directory reader (re-stated from zip.test.ts) with patch positions. */
function parseZip(zip: Uint8Array): ParsedEntry[] {
  const buf = Buffer.from(zip);
  assert.ok(buf.length >= 22, 'ZIP must at least hold an EOCD record');
  const eocdOffset = buf.length - 22;
  assert.equal(buf.readUInt32LE(eocdOffset), 0x06054b50, 'EOCD signature');
  const count = buf.readUInt16LE(eocdOffset + 10);
  const centralSize = buf.readUInt32LE(eocdOffset + 12);
  const centralOffset = buf.readUInt32LE(eocdOffset + 16);
  assert.equal(centralOffset + centralSize, eocdOffset, 'central directory must end at EOCD');

  const entries: ParsedEntry[] = [];
  let cursor = centralOffset;
  for (let i = 0; i < count; i += 1) {
    assert.equal(buf.readUInt32LE(cursor), 0x02014b50, `central header ${i}`);
    const method = buf.readUInt16LE(cursor + 10);
    const crc = buf.readUInt32LE(cursor + 16);
    const size = buf.readUInt32LE(cursor + 24);
    const nameLen = buf.readUInt16LE(cursor + 28);
    const extraLen = buf.readUInt16LE(cursor + 30);
    const commentLen = buf.readUInt16LE(cursor + 32);
    const localOffset = buf.readUInt32LE(cursor + 42);
    const name = buf.subarray(cursor + 46, cursor + 46 + nameLen).toString('utf8');
    entries.push({ name, crc, size, method, localOffset, centralPos: cursor });
    cursor += 46 + nameLen + extraLen + commentLen;
  }
  assert.equal(cursor, centralOffset + centralSize, 'central directory walk must consume it all');
  return entries;
}

function dataStartOf(zip: Uint8Array, entry: ParsedEntry): number {
  const buf = Buffer.from(zip);
  const off = entry.localOffset;
  assert.equal(buf.readUInt32LE(off), 0x04034b50, `local header of ${entry.name}`);
  const nameLen = buf.readUInt16LE(off + 26);
  const extraLen = buf.readUInt16LE(off + 28);
  return off + 30 + nameLen + extraLen;
}

function unzip(zip: Uint8Array): ZipEntryInput[] {
  return parseZip(zip).map((e) => ({
    name: e.name,
    data: Buffer.from(zip.subarray(dataStartOf(zip, e), dataStartOf(zip, e) + e.size)),
  }));
}

function readJson(zip: Uint8Array, name: string): Record<string, unknown> {
  const entry = unzip(zip).find((e) => e.name === name);
  assert.ok(entry, `${name} present`);
  return JSON.parse(Buffer.from(entry.data).toString('utf8')) as Record<string, unknown>;
}

/** Edit one JSON document inside an otherwise byte-identical archive (CRCs recomputed). */
function editJson(zip: Uint8Array, name: string, mutate: (parsed: Record<string, unknown>) => void): Uint8Array {
  const entries = unzip(zip);
  const target = entries.find((e) => e.name === name);
  assert.ok(target, `${name} present`);
  const parsed = JSON.parse(Buffer.from(target.data).toString('utf8')) as Record<string, unknown>;
  mutate(parsed);
  const encoded = new TextEncoder().encode(JSON.stringify(parsed, null, 2));
  return buildStoreZip(
    entries.map((e) => (e.name === name ? { name, data: encoded } : e))
  );
}

function clonePatch(zip: Uint8Array, mutate: (buf: Buffer, entries: ParsedEntry[]) => void): Uint8Array {
  const out = Uint8Array.from(zip);
  const entries = parseZip(out);
  mutate(Buffer.from(out.buffer, out.byteOffset, out.byteLength), entries);
  return out;
}

const encoder = new TextEncoder();
function jsonBytes(value: unknown): Uint8Array {
  return encoder.encode(JSON.stringify(value));
}

// --- parseRestoreArchive --------------------------------------------------------------------

describe('parseRestoreArchive: export → parse round-trip', () => {
  it('restores the original vault byte-for-byte (records, evidence, chain, customs, profile)', async () => {
    const vault = await fixtureVault();
    const zip = exportVaultZipBundle(vault, account);
    const restored = await parseRestoreArchive(zip, { accountEmail: account.email });

    assert.deepEqual(restored.records, vault.records, 'records + evidence must round-trip exactly');
    assert.deepEqual(restored.profile, vault.profile);
    assert.deepEqual(restored.custom_brokers, vault.custom_brokers);
    assert.deepEqual(restored.audit_log, vault.audit_log, 'audit chain must pass through intact');
    const chain = await verifyLedgerChain(restored.audit_log);
    assert.equal(chain.valid, true, 'chain must verify after restore');
  });

  it('migrates a schema-5 archive: re-stamps every digest and binds entry.id', async () => {
    const vault = await fixtureVault();
    const legacyChain = await buildChain(3, fixtureHashV5);
    const legacy = buildStoreZip(
      unzip(exportVaultZipBundle(vault, account)).map((entry) => {
        if (entry.name === 'manifest.json') {
          const manifest = JSON.parse(Buffer.from(entry.data).toString('utf8')) as object;
          return { name: entry.name, data: jsonBytes({ ...manifest, schema_version: 5 }) };
        }
        if (entry.name !== 'ledger.json') return entry;
        const ledger = JSON.parse(Buffer.from(entry.data).toString('utf8')) as object;
        return { name: entry.name, data: jsonBytes({ ...ledger, audit_log: legacyChain }) };
      })
    );

    const restored = await parseRestoreArchive(legacy, { accountEmail: account.email });
    assert.equal(
      (await verifyLedgerChain(restored.audit_log)).valid,
      true,
      'the re-stamped chain must verify under the v6 pre-image'
    );
    assert.deepEqual(
      restored.audit_log.map((e) => e.id),
      legacyChain.map((e) => e.id),
      'migration keeps the entries — only the digests change'
    );
    const tampered = restored.audit_log.map((e) => ({ ...e, id: `swapped-${e.id}` }));
    assert.equal(
      (await verifyLedgerChain(tampered)).valid,
      false,
      'entry.id must be bound once migrated'
    );
  });

  it('rejects a schema-5 archive whose legacy chain is already broken', async () => {
    const vault = await fixtureVault();
    const legacyChain = await buildChain(3, fixtureHashV5);
    legacyChain[1] = { ...legacyChain[1], summary: 'nothing to see here' };
    const legacy = buildStoreZip(
      unzip(exportVaultZipBundle(vault, account)).map((entry) => {
        if (entry.name === 'manifest.json') {
          const manifest = JSON.parse(Buffer.from(entry.data).toString('utf8')) as object;
          return { name: entry.name, data: jsonBytes({ ...manifest, schema_version: 5 }) };
        }
        if (entry.name !== 'ledger.json') return entry;
        const ledger = JSON.parse(Buffer.from(entry.data).toString('utf8')) as object;
        return { name: entry.name, data: jsonBytes({ ...ledger, audit_log: legacyChain }) };
      })
    );

    await assert.rejects(
      () => parseRestoreArchive(legacy, { accountEmail: account.email }),
      /audit ledger chain is broken/,
      'a broken legacy chain must not be laundered into a valid v6 one'
    );
  });

  it('rejects an archive whose evidence SHA-256 does not match the stored bytes', async () => {
    const vault = await fixtureVault({ corruptEvidenceSha: true });
    const zip = exportVaultZipBundle(vault, account);
    await assert.rejects(
      () => parseRestoreArchive(zip, { accountEmail: account.email }),
      /SHA-256 mismatch/
    );
  });

  it('still restores a legacy archive that lacks file_name/mime_type/note/origin/updated_at', async () => {
    const vault = await fixtureVault();
    const zip = exportVaultZipBundle(vault, account);
    const legacy = buildStoreZip(
      unzip(zip).map((entry) => {
        if (entry.name !== 'ledger.json') return entry;
        const parsed = JSON.parse(Buffer.from(entry.data).toString('utf8')) as {
          records: Array<Record<string, unknown>>;
          evidence: Array<Record<string, unknown>>;
        };
        for (const r of parsed.records) delete r.updated_at;
        for (const m of parsed.evidence) {
          delete m.file_name;
          delete m.mime_type;
          delete m.note;
          delete m.origin;
        }
        return { name: entry.name, data: jsonBytes(parsed) };
      })
    );

    const restored = await parseRestoreArchive(legacy, { accountEmail: account.email });
    const alpha = restored.records['broker-alpha'];
    assert.ok(alpha, 'broker-alpha restored');
    assert.equal(alpha.evidence.length, 3);
    const png = alpha.evidence.find((e) => e.id === PNG_ID)!;
    assert.equal(png.file_name, `${PNG_ID}.png`, 'file_name falls back to the archive filename');
    assert.equal(png.mime_type, 'image/png', 'mime falls back from the extension');
    assert.equal(png.note, '', 'note falls back to empty');
    assert.equal(
      png.origin,
      'self_attested_receipt',
      'a pre-v6 archive must not be upgraded to a stronger origin claim'
    );
    assert.ok(Number.isSafeInteger(alpha.updated_at) && alpha.updated_at >= T0, 'updated_at computed');
    assert.equal((await verifyLedgerChain(restored.audit_log)).valid, true);
    assert.deepEqual(restored.custom_brokers, vault.custom_brokers);
  });
});

describe('parseRestoreArchive: ZIP structure and ZIP-slip', () => {
  const hostileNames = [
    '../evil.json',
    '/abs.json',
    'evidence/../../x.json',
    'C:\\x.json',
    'e\u0000vil.json',
  ];

  it('rejects traversal, absolute, drive-letter and NUL entry names', async () => {
    for (const name of hostileNames) {
      const zip = buildStoreZip([
        { name: 'manifest.json', data: jsonBytes({}) },
        { name: 'ledger.json', data: jsonBytes({}) },
        { name: 'profile.json', data: jsonBytes({}) },
        { name, data: encoder.encode('x') },
      ]);
      await assert.rejects(
        () => parseRestoreArchive(zip, { accountEmail: account.email }),
        /not allowed/,
        `hostile name must be rejected: ${JSON.stringify(name)}`
      );
    }
  });

  it('rejects an unknown entry name', async () => {
    const zip = exportVaultZipBundle(await fixtureVault(), account);
    const withEvil = buildStoreZip([...unzip(zip), { name: 'evil.txt', data: encoder.encode('x') }]);
    await assert.rejects(
      () => parseRestoreArchive(withEvil, { accountEmail: account.email }),
      /not allowed/
    );
  });

  it('rejects duplicate entry names', async () => {
    const zip = exportVaultZipBundle(await fixtureVault(), account);
    const withDup = buildStoreZip([
      ...unzip(zip),
      { name: `evidence/${PNG_ID}.png`, data: encoder.encode('dup') },
    ]);
    await assert.rejects(
      () => parseRestoreArchive(withDup, { accountEmail: account.email }),
      /duplicate/
    );
  });

  it('rejects a deflated (method 8) entry', async () => {
    const zip = exportVaultZipBundle(await fixtureVault(), account);
    const deflated = clonePatch(zip, (buf, entries) => {
      const target = entries.find((e) => e.name === 'ledger.json')!;
      buf.writeUInt16LE(8, target.localOffset + 8);
      buf.writeUInt16LE(8, target.centralPos + 10);
    });
    await assert.rejects(
      () => parseRestoreArchive(deflated, { accountEmail: account.email }),
      /compression method/
    );
  });

  it('rejects a CRC-32 corruption in any entry', async () => {
    const zip = exportVaultZipBundle(await fixtureVault(), account);
    const corrupted = clonePatch(zip, (buf, entries) => {
      const target = entries.find((e) => e.name === 'ledger.json')!;
      buf[dataStartOf(buf, target)] ^= 0xff;
    });
    await assert.rejects(
      () => parseRestoreArchive(corrupted, { accountEmail: account.email }),
      /CRC mismatch/
    );
  });

  it('rejects a truncated archive', async () => {
    const zip = exportVaultZipBundle(await fixtureVault(), account);
    const truncated = zip.subarray(0, zip.length - 10);
    await assert.rejects(
      () => parseRestoreArchive(truncated, { accountEmail: account.email }),
      /structure/
    );
  });

  it('rejects a local-header offset pointing outside the file', async () => {
    const zip = exportVaultZipBundle(await fixtureVault(), account);
    const oob = clonePatch(zip, (buf, entries) => {
      const target = entries.find((e) => e.name === 'ledger.json')!;
      buf.writeUInt32LE(zip.length + 999, target.centralPos + 42);
    });
    await assert.rejects(() => parseRestoreArchive(oob, { accountEmail: account.email }), /structure/);
  });

  it('rejects a missing required top-level document', async () => {
    const zip = exportVaultZipBundle(await fixtureVault(), account);
    const missing = buildStoreZip(unzip(zip).filter((e) => e.name !== 'profile.json'));
    await assert.rejects(
      () => parseRestoreArchive(missing, { accountEmail: account.email }),
      /missing required/
    );
  });
});

describe('parseRestoreArchive: anti-ZIP-bomb bounds (checked on claims, before any read)', () => {
  it('rejects an archive with more than 512 entries', async () => {
    const entries: ZipEntryInput[] = [
      { name: 'manifest.json', data: jsonBytes({}) },
      { name: 'ledger.json', data: jsonBytes({}) },
      { name: 'profile.json', data: jsonBytes({}) },
    ];
    for (let i = 0; i < 510; i += 1) {
      entries.push({ name: `evidence/e${i}.bin`, data: new Uint8Array(1) });
    }
    assert.equal(entries.length, 513, 'fixture must exceed the 512-entry bound');
    const zip = buildStoreZip(entries);
    await assert.rejects(() => parseRestoreArchive(zip, { accountEmail: account.email }), /too many entries/);
  });

  it('rejects a JSON entry larger than 264 KB', async () => {
    const zip = buildStoreZip([
      { name: 'manifest.json', data: jsonBytes({}) },
      {
        name: 'ledger.json',
        data: jsonBytes({ pad: 'x'.repeat(280_000) }),
      },
      { name: 'profile.json', data: jsonBytes({}) },
    ]);
    await assert.rejects(() => parseRestoreArchive(zip, { accountEmail: account.email }), /too large/);
  });

  it('rejects an archive whose entries total more than 3 MB uncompressed', async () => {
    const zip = buildStoreZip([
      { name: 'manifest.json', data: jsonBytes({}) },
      { name: 'ledger.json', data: jsonBytes({}) },
      { name: 'profile.json', data: jsonBytes({}) },
      { name: 'evidence/a.bin', data: new Uint8Array(1_100_000) },
      { name: 'evidence/b.bin', data: new Uint8Array(1_100_000) },
      { name: 'evidence/c.bin', data: new Uint8Array(1_100_000) },
    ]);
    await assert.rejects(() => parseRestoreArchive(zip, { accountEmail: account.email }), /3 MB/);
  });

  it('rejects headers claiming a 4 GB entry (bound fires before any read)', async () => {
    const zip = exportVaultZipBundle(await fixtureVault(), account);
    const huge = clonePatch(zip, (buf, entries) => {
      const target = entries.find((e) => e.name === 'ledger.json')!;
      // local: compressed@18, uncompressed@22; central: compressed@20, uncompressed@24
      buf.writeUInt32LE(4_000_000_000, target.localOffset + 18);
      buf.writeUInt32LE(4_000_000_000, target.localOffset + 22);
      buf.writeUInt32LE(4_000_000_000, target.centralPos + 20);
      buf.writeUInt32LE(4_000_000_000, target.centralPos + 24);
    });
    await assert.rejects(() => parseRestoreArchive(huge, { accountEmail: account.email }), /too large/);
  });

  it('rejects headers claiming a tiny size when the stored CRC covers more bytes', async () => {
    const zip = exportVaultZipBundle(await fixtureVault(), account);
    const shrunk = clonePatch(zip, (buf, entries) => {
      const target = entries.find((e) => e.name === 'ledger.json')!;
      buf.writeUInt32LE(10, target.localOffset + 18);
      buf.writeUInt32LE(10, target.localOffset + 22);
      buf.writeUInt32LE(10, target.centralPos + 20);
      buf.writeUInt32LE(10, target.centralPos + 24);
    });
    await assert.rejects(() => parseRestoreArchive(shrunk, { accountEmail: account.email }), /CRC mismatch/);
  });
});

describe('parseRestoreArchive: payload integrity', () => {
  it('rejects evidence metadata pointing at a file that is not in the archive', async () => {
    const zip = exportVaultZipBundle(await fixtureVault(), account);
    const missing = buildStoreZip(unzip(zip).filter((e) => e.name !== `evidence/${JPG_ID}.jpg`));
    await assert.rejects(
      () => parseRestoreArchive(missing, { accountEmail: account.email }),
      /missing/
    );
  });

  it('rejects evidence metadata referencing a broker that has no record', async () => {
    const zip = exportVaultZipBundle(await fixtureVault(), account);
    const orphan = editJson(zip, 'ledger.json', (parsed) => {
      const evidence = parsed.evidence as Array<Record<string, unknown>>;
      evidence[0].broker_id = 'ghost-broker';
    });
    await assert.rejects(
      () => parseRestoreArchive(orphan, { accountEmail: account.email }),
      /unknown broker/
    );
  });

  it('rejects a tampered audit entry (hash chain breaks)', async () => {
    const zip = exportVaultZipBundle(await fixtureVault(), account);
    const tampered = editJson(zip, 'ledger.json', (parsed) => {
      const audit = parsed.audit_log as Array<Record<string, unknown>>;
      audit[1].summary = 'nothing to see here';
    });
    await assert.rejects(() => parseRestoreArchive(tampered, { accountEmail: account.email }), /chain/);
  });

  it('rejects manifest counts that do not match the actual contents', async () => {
    const zip = exportVaultZipBundle(await fixtureVault(), account);
    const lying = editJson(zip, 'manifest.json', (parsed) => {
      (parsed.counts as Record<string, number>).brokers = 99;
    });
    await assert.rejects(() => parseRestoreArchive(lying, { accountEmail: account.email }), /counts/);
  });

  it('refuses an archive exported for a different account', async () => {
    const zip = exportVaultZipBundle(await fixtureVault(), account);
    await assert.rejects(
      () => parseRestoreArchive(zip, { accountEmail: 'mallory@example.test' }),
      /different account/
    );
  });

  it('rejects an unsupported manifest schema version', async () => {
    const zip = exportVaultZipBundle(await fixtureVault(), account);
    const old = editJson(zip, 'manifest.json', (parsed) => {
      parsed.schema_version = 4;
    });
    await assert.rejects(() => parseRestoreArchive(old, { accountEmail: account.email }), /schema version/);
  });

  it('rejects a record with an invalid state', async () => {
    const zip = exportVaultZipBundle(await fixtureVault(), account);
    const bad = editJson(zip, 'ledger.json', (parsed) => {
      const records = parsed.records as Array<Record<string, unknown>>;
      records[0].state = 'bogus';
    });
    await assert.rejects(() => parseRestoreArchive(bad, { accountEmail: account.email }), /state/);
  });

  it('rejects a custom broker whose opt-out URL is not https', async () => {
    const zip = exportVaultZipBundle(await fixtureVault(), account);
    const bad = editJson(zip, 'ledger.json', (parsed) => {
      const customs = parsed.custom_brokers as Array<Record<string, unknown>>;
      customs[0].opt_out_url = 'http://acme.example/opt';
    });
    await assert.rejects(() => parseRestoreArchive(bad, { accountEmail: account.email }), /custom broker/);
  });

  it('rejects a custom broker id that collides with the catalog', async () => {
    const zip = exportVaultZipBundle(await fixtureVault(), account);
    const bad = editJson(zip, 'ledger.json', (parsed) => {
      const customs = parsed.custom_brokers as Array<Record<string, unknown>>;
      customs[0].id = 'spokeo';
    });
    await assert.rejects(() => parseRestoreArchive(bad, { accountEmail: account.email }), /catalog/);
  });

  it('rejects two custom brokers sharing one domain', async () => {
    const zip = exportVaultZipBundle(await fixtureVault(), account);
    const bad = editJson(zip, 'ledger.json', (parsed) => {
      const customs = parsed.custom_brokers as Array<Record<string, unknown>>;
      customs.push({ ...customs[0], id: 'custom-acme-removal-2', name: 'Acme Two' });
    });
    await assert.rejects(() => parseRestoreArchive(bad, { accountEmail: account.email }), /already exists/);
  });
});

// --- restoreVaultFromZip (orchestrator) ------------------------------------------------------

const realFetch = globalThis.fetch;
let syncBodies: Array<Record<string, unknown>>;
let blobPuts: string[];

beforeEach(() => {
  setCsrfToken('test-csrf-token');
  syncBodies = [];
  blobPuts = [];
  globalThis.fetch = (async (input: unknown, init: RequestInit = {}) => {
    // Blob uploads are part of a restore, but the sync assertions below are about /api/vault.
    if (init.body && String(input).endsWith('/api/vault')) {
      syncBodies.push(JSON.parse(String(init.body)) as Record<string, unknown>);
    }
    if (init.method === 'PUT' && String(input).includes('/api/evidence-blob/')) {
      blobPuts.push(String(input).split('/').pop()!);
    }
    return new Response(JSON.stringify({ ok: true, csrfToken: 'test-csrf-token' }), {
      status: 200,
      headers: { 'content-type': 'application/json' },
    });
  }) as typeof fetch;
});

afterEach(() => {
  globalThis.fetch = realFetch;
});

async function makeSession(): Promise<{ session: UnlockedSession; activeVault: VaultData }> {
  const masterKeyBytes = randomBytes(32);
  const pwWrap = await wrapMasterKey(masterKeyBytes, PASSWORD, 600_000);
  const activeVault: VaultData = {
    schema_version: 6,
    created_at: T0 - 12_345,
    profile: null,
    records: {},
    audit_log: [],
    exposure: createDefaultExposureState(),
  };
  const session: UnlockedSession = {
    email: account.email,
    vaultKey: await importVaultKey(masterKeyBytes),
    masterKeyBytes,
    account: {
      ...account,
      password_salt_b64: pwWrap.saltB64,
      password_wrapped_master_b64: pwWrap.wrappedB64,
      password_wrap_iv_b64: pwWrap.ivB64,
      iterations: 600_000,
    },
    vault: activeVault,
  };
  return { session, activeVault };
}

describe('restoreVaultFromZip', () => {
  it('re-encrypts the archive into the active vault and syncs with nextRecheckAt', async () => {
    const { session, activeVault } = await makeSession();
    const archived = await fixtureVault();
    const zip = exportVaultZipBundle(archived, account);

    const restored = await restoreVaultFromZip(session, zip, {
      password: PASSWORD,
      confirmationText: 'RESTORE',
    });

    assert.notEqual(restored, session, 'a new session reference is returned');
    assert.equal(restored.vault.created_at, activeVault.created_at, 'created_at preserved active-side');
    assert.deepEqual(restored.vault.exposure, activeVault.exposure, 'exposure preserved active-side');
    assert.deepEqual(restored.vault.records, archived.records, 'records come from the archive');
    assert.deepEqual(restored.vault.profile, archived.profile);
    assert.deepEqual(restored.vault.custom_brokers, archived.custom_brokers);

    const audit = restored.vault.audit_log;
    assert.equal(audit.length, archived.audit_log.length + 1, 'one vault_restored entry appended');
    const last = audit[audit.length - 1];
    assert.equal(last.action, 'vault_restored');
    assert.equal(last.broker_id, null);
    assert.match(last.summary, /Restored 3 broker records/);
    assert.ok((await verifyLedgerChain(audit)).valid, 'chain valid after the appended entry');

    assert.equal(syncBodies.length, 1, 'exactly one vault sync');
    const body = syncBodies[0];
    assert.equal(body.nextRecheckAt, T0 + 86_400_000, 'bare integer timestamp rides the sync');
    const env = JSON.parse(String(body.vaultEnvelope)) as { iv_b64: string; ciphertext_b64: string };
    const decrypted = await decryptVaultJson<VaultData>(session.vaultKey, env.iv_b64, env.ciphertext_b64);
    assert.deepEqual(
      decrypted,
      {
        ...restored.vault,
        records: Object.fromEntries(
          Object.entries(restored.vault.records).map(([id, rec]) => [
            id,
            { ...rec, evidence: rec.evidence.map((ev) => ({ ...ev, data_url: '' })) },
          ])
        ),
      },
      'the synced envelope carries evidence references, not bytes'
    );
    assert.equal(blobPuts.length, 3, 'all artifacts travel as encrypted blobs');
    assert.equal(nextRecheckAt(restored.vault.records), T0 + 86_400_000, 'fixture expectation sanity');
  });

  it('rejects a wrong password with zero mutation and zero network', async () => {
    const { session, activeVault } = await makeSession();
    const zip = exportVaultZipBundle(await fixtureVault(), account);

    await assert.rejects(
      () => restoreVaultFromZip(session, zip, { password: 'nope', confirmationText: 'RESTORE' }),
      /incorrect password/
    );
    assert.equal(syncBodies.length, 0, 'nothing crossed the wire');
    assert.equal(session.vault, activeVault, 'the active vault is untouched');
  });

  it('rejects a wrong confirmation phrase with zero mutation and zero network', async () => {
    const { session, activeVault } = await makeSession();
    const zip = exportVaultZipBundle(await fixtureVault(), account);

    await assert.rejects(
      () => restoreVaultFromZip(session, zip, { password: PASSWORD, confirmationText: 'restore' }),
      /RESTORE/
    );
    assert.equal(syncBodies.length, 0, 'nothing crossed the wire');
    assert.equal(session.vault, activeVault, 'the active vault is untouched');
  });
});

// --- .glvault: passphrase-encrypted backup container -----------------------------------------

describe('.glvault container', () => {
  const PASSPHRASE = 'correct-horse-battery-staple';

  it('seals a ZIP bundle and leaks none of its contents in the clear', async () => {
    const sealed = await exportVaultGlvault(await fixtureVault(), account, PASSPHRASE);
    const text = Buffer.from(sealed).toString('utf8');
    assert.ok(!text.includes('manifest.json'), 'no ZIP entry names in the clear');
    assert.ok(!text.includes(account.email), 'no account email in the clear');
    assert.ok(!text.includes('iVBORw0KGgo'), 'no evidence base64 in the clear');

    const zip = await decryptGlvault(sealed, PASSPHRASE);
    assert.deepEqual(
      Array.from(zip.subarray(0, 4)),
      [0x50, 0x4b, 0x03, 0x04],
      'decrypted bytes must be a ZIP archive'
    );
  });

  it('feeds the restore pipeline end to end', async () => {
    const archived = await fixtureVault();
    const sealed = await exportVaultGlvault(archived, account, PASSPHRASE);
    const { session } = await makeSession();

    const restored = await restoreVaultFromZip(session, await decryptGlvault(sealed, PASSPHRASE), {
      password: PASSWORD,
      confirmationText: 'RESTORE',
    });
    assert.deepEqual(restored.vault.records, archived.records);
  });

  it('rejects a wrong passphrase', async () => {
    const sealed = await exportVaultGlvault(await fixtureVault(), account, PASSPHRASE);
    await assert.rejects(() => decryptGlvault(sealed, 'not-the-passphrase'), /Wrong backup passphrase/);
  });

  it('rejects tampered ciphertext', async () => {
    const sealed = await exportVaultGlvault(await fixtureVault(), account, PASSPHRASE);
    const doc = JSON.parse(Buffer.from(sealed).toString('utf8')) as { ciphertext_b64: string };
    doc.ciphertext_b64 = `A${doc.ciphertext_b64.slice(1)}`;
    await assert.rejects(
      () => decryptGlvault(new TextEncoder().encode(JSON.stringify(doc)), PASSPHRASE),
      /Wrong backup passphrase/
    );
  });

  it('refuses a passphrase under the minimum length', async () => {
    await assert.rejects(
      async () => exportVaultGlvault(await fixtureVault(), account, 'short'),
      /at least 10 characters/
    );
  });

  it('refuses bytes that are not a .glvault container', async () => {
    await assert.rejects(
      () => decryptGlvault(new TextEncoder().encode('{"format":"something-else"}'), PASSPHRASE),
      /Not a GhostLedger encrypted backup/
    );
  });

  it('refuses a hostile KDF work factor instead of grinding on it', async () => {
    const sealed = await exportVaultGlvault(await fixtureVault(), account, PASSPHRASE);
    const doc = JSON.parse(Buffer.from(sealed).toString('utf8')) as {
      kdf: { iterations: number };
    };
    doc.kdf.iterations = 10_000_000_000;
    await assert.rejects(
      () => decryptGlvault(new TextEncoder().encode(JSON.stringify(doc)), PASSPHRASE),
      /malformed/
    );
  });
});
