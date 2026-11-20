import { describe, it, expect, beforeEach, afterEach } from 'vitest';
import fs from 'node:fs';
import path from 'node:path';
import os from 'node:os';
import crypto from 'node:crypto';
import { Vault } from '../vault.js';
import { SCHEMA_VERSION } from '../vault.js';
import { exportVaultBundle } from '../export.js';
import { readZip } from './helpers/zip-reader.js';

/** Distinctive synthetic PII — must never appear in logs or entry names. */
const PII = {
  first: 'Zebulon',
  last: 'Quixote',
  email: 'zebulon.quixote@example.com',
  city: 'Xanadu',
  phone: '+15550001111',
};

interface Manifest {
  format: string;
  format_version: number;
  schema_version: number;
  exported_at: number;
  counts: {
    broker_records: number;
    evidence: number;
    evidence_files: number;
    audit_entries: number;
    addresses: number;
    phones: number;
  };
}

describe('exportVaultBundle', () => {
  let tempDir: string;
  let vault: Vault;
  const testPass = 'CorrectHorseBatteryStaple123!';
  let afterHash = '';

  beforeEach(async () => {
    tempDir = path.join(os.tmpdir(), `ghostledger-export-test-${crypto.randomBytes(8).toString('hex')}`);
    vault = new Vault({ vaultDir: tempDir });
    await vault.unlock(testPass);

    vault.saveProfile({
      name_first: PII.first,
      name_last: PII.last,
      email: PII.email,
    });
    vault.addAddress({
      id: crypto.randomUUID(),
      city: PII.city,
      state: 'WA',
      zip: '98101',
      is_current: true,
    });
    vault.addPhone({ id: crypto.randomUUID(), number: PII.phone, label: 'mobile' });

    const found = vault.updateBrokerState('spokeo', 'found');
    const shotsDir = path.join(tempDir, 'screenshots');
    fs.mkdirSync(shotsDir, { recursive: true });
    const beforePath = path.join(shotsDir, `${found.id}-before_scan.png`);
    fs.writeFileSync(beforePath, 'before-scan-bytes');
    vault.addEvidence(found.id, 'before_scan', beforePath);

    const submitted = vault.updateBrokerState('spokeo', 'submitted');
    const afterPath = path.join(shotsDir, `${submitted.id}-after_submit.png`);
    fs.writeFileSync(afterPath, 'after-submit-bytes');
    const ev = vault.addEvidence(submitted.id, 'after_submit', afterPath);
    afterHash = ev.sha256 ?? '';

    vault.updateBrokerState('whitepages', 'found');
  });

  afterEach(() => {
    vault.lock();
    if (fs.existsSync(tempDir)) {
      fs.rmSync(tempDir, { recursive: true, force: true });
    }
  });

  it('bundles manifest, ledger, profile, and evidence entries', () => {
    const parsed = readZip(exportVaultBundle(vault, path.join(tempDir, 'screenshots')));
    const names = parsed.map((e) => e.name);

    expect(names).toContain('manifest.json');
    expect(names).toContain('ledger.json');
    expect(names.every((n) => n === 'manifest.json' || n === 'ledger.json' || n === 'profile.json' || n.startsWith('evidence/'))).toBe(true);
    expect(names.filter((n) => n.startsWith('evidence/'))).toHaveLength(2);
  });

  it('manifest counts match the database exactly', () => {
    const parsed = readZip(exportVaultBundle(vault, path.join(tempDir, 'screenshots')));
    const manifest = JSON.parse(
      parsed.find((e) => e.name === 'manifest.json')!.data.toString('utf8'),
    ) as Manifest;

    expect(manifest.format).toBe('ghostledger-export');
    expect(manifest.schema_version).toBe(SCHEMA_VERSION);
    expect(manifest.counts.broker_records).toBe(vault.getBrokerRecords().length);
    expect(manifest.counts.evidence).toBe(
      vault.getBrokerRecords().reduce((n, r) => n + vault.getEvidenceForRecord(r.id).length, 0),
    );
    expect(manifest.counts.evidence_files).toBe(2);
    expect(manifest.counts.audit_entries).toBe(vault.getAuditLog().length);
    expect(manifest.counts.addresses).toBe(vault.getAddresses().length);
    expect(manifest.counts.phones).toBe(vault.getPhones().length);
  });

  it('uses uuid-only evidence entry names (no PII, no broker slugs)', () => {
    const parsed = readZip(exportVaultBundle(vault, path.join(tempDir, 'screenshots')));
    const evidenceNames = parsed
      .map((e) => e.name)
      .filter((n) => n.startsWith('evidence/'));

    for (const name of evidenceNames) {
      expect(name).toMatch(/^evidence\/[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}\.png$/);
    }
    for (const name of parsed.map((e) => e.name)) {
      for (const marker of Object.values(PII)) {
        expect(name).not.toContain(marker);
      }
    }
  });

  it('round-trips ledger states and evidence hashes', () => {
    const parsed = readZip(exportVaultBundle(vault, path.join(tempDir, 'screenshots')));
    const ledger = JSON.parse(
      parsed.find((e) => e.name === 'ledger.json')!.data.toString('utf8'),
    ) as {
      broker_records: Array<{ broker_id: string; state: string; evidence: Array<{ sha256: string | null; kind: string }> }>;
    };

    const byId = new Map(ledger.broker_records.map((r) => [r.broker_id, r]));
    expect(byId.get('spokeo')?.state).toBe('submitted');
    expect(byId.get('whitepages')?.state).toBe('found');
    const after = byId
      .get('spokeo')!
      .evidence.find((e) => e.kind === 'after_submit');
    expect(after?.sha256).toBe(afterHash);

    // profile.json contains the user's own data (export contents decision #1)
    const profile = JSON.parse(
      parsed.find((e) => e.name === 'profile.json')!.data.toString('utf8'),
    ) as { profile: { name_first: string } };
    expect(profile.profile.name_first).toBe(PII.first);

    // evidence bytes survive the round trip
    const afterEntry = parsed.find((e) => e.name.startsWith('evidence/'));
    expect(afterEntry?.data.toString('utf8')).toMatch(/bytes$/);
  });

  it('emits zero PII to the console while exporting', () => {
    const captured: string[] = [];
    const methods = ['log', 'warn', 'error', 'info', 'debug'] as const;
    const originals = methods.map((m) => console[m]);
    for (const m of methods) {
      console[m] = (...args: unknown[]) => {
        captured.push(args.map((a) => String(a)).join(' '));
      };
    }
    try {
      exportVaultBundle(vault, path.join(tempDir, 'screenshots'));
    } finally {
      methods.forEach((m, i) => {
        console[m] = originals[i]!;
      });
    }

    for (const line of captured) {
      for (const marker of Object.values(PII)) {
        expect(line).not.toContain(marker);
      }
    }
  });
});
