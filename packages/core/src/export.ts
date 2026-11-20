/**
 * Builds the user's data-ownership export bundle as a store-only ZIP.
 *
 * Contents (decision #1): manifest.json (counts), ledger.json (broker
 * records + evidence metadata + audit log), profile.json (the user's own
 * profile/addresses/phones), and evidence/{uuid}.png screenshots.
 * Entry names are uuid/fixed — never PII. The bundle is assembled fully
 * in memory: no temp files, no log lines with content.
 */
import fs from 'node:fs';
import path from 'node:path';
import { createZip, type ZipEntry } from './zip.js';
import { SCHEMA_VERSION, type Vault } from './vault.js';

interface ManifestCounts {
  broker_records: number;
  evidence: number;
  evidence_files: number;
  audit_entries: number;
  addresses: number;
  phones: number;
}

/** Resolves an evidence path (absolute as-is, basename against screenshotsDir). */
function resolveEvidencePath(screenshotsDir: string, filePath: string): string {
  return path.isAbsolute(filePath) ? filePath : path.join(screenshotsDir, filePath);
}

function evidenceEntries(vault: Vault, screenshotsDir: string): ZipEntry[] {
  const entries: ZipEntry[] = [];
  for (const record of vault.getBrokerRecords()) {
    for (const ev of vault.getEvidenceForRecord(record.id)) {
      const src = resolveEvidencePath(screenshotsDir, ev.file_path);
      if (!fs.existsSync(src)) continue;
      entries.push({ name: `evidence/${ev.id}.png`, data: fs.readFileSync(src) });
    }
  }
  return entries;
}

function countEvidence(vault: Vault): number {
  return vault
    .getBrokerRecords()
    .reduce((n, r) => n + vault.getEvidenceForRecord(r.id).length, 0);
}

function jsonEntry(name: string, value: unknown): ZipEntry {
  return { name, data: JSON.stringify(value, null, 2) };
}

/** Assembles the full export archive. `screenshotsDir` holds the evidence files. */
export function exportVaultBundle(vault: Vault, screenshotsDir: string): Buffer {
  const records = vault.getBrokerRecords();
  const evidence = evidenceEntries(vault, screenshotsDir);
  const counts: ManifestCounts = {
    broker_records: records.length,
    evidence: countEvidence(vault),
    evidence_files: evidence.length,
    audit_entries: vault.getAuditLog().length,
    addresses: vault.getAddresses().length,
    phones: vault.getPhones().length,
  };

  const ledger = {
    broker_records: records.map((r) => ({
      ...r,
      evidence: vault.getEvidenceForRecord(r.id),
    })),
    audit_log: vault.getAuditLog(),
  };

  return createZip([
    jsonEntry('manifest.json', {
      format: 'ghostledger-export',
      format_version: 1,
      schema_version: SCHEMA_VERSION,
      exported_at: Date.now(),
      counts,
    }),
    jsonEntry('ledger.json', ledger),
    jsonEntry('profile.json', {
      profile: vault.getProfile(),
      addresses: vault.getAddresses(),
      phones: vault.getPhones(),
    }),
    ...evidence,
  ]);
}
