/**
 * Legal evidence dossier model — chronological proof assembled from the
 * vault (exposure → submission → audit history), hash-chain verification
 * status, and the statutory notice appended only when overdue.
 * Pure reads + string building: zero network, zero writes.
 */
import type { Vault } from './vault.js';
import type { BrokerSpec } from './schemas/broker-spec.js';
import type { Evidence } from './schemas/record.js';
import { generateLegalNotice, isoDate } from './legal-notice.js';

export type DossierSectionKind = 'exposure' | 'submission' | 'audit' | 'chain' | 'notice';

export interface DossierSection {
  kind: DossierSectionKind;
  title: string;
  lines: string[];
  /** Event time (unix ms) when the section is time-anchored. */
  at?: number;
}

export interface DossierModel {
  brokerId: string;
  brokerName: string;
  generatedAt: number;
  chainOk: boolean;
  tipHash: string;
  sections: DossierSection[];
}

function evidenceLines(evidence: Evidence[], at: number | undefined): string[] {
  if (evidence.length === 0) {
    return [`No evidence recorded${at !== undefined ? ` (recorded ${isoDate(at)})` : ''}.`];
  }
  return evidence.map(
    (e) => `${e.kind} @ ${isoDate(e.taken_at)} — sha256 ${e.sha256 ?? 'unrecorded (legacy)'}`,
  );
}

export function buildDossierModel(vault: Vault, spec: BrokerSpec, now: number): DossierModel {
  const record = vault.getBrokerRecord(spec.id);
  if (!record) {
    throw new Error(`No record for broker "${spec.id}" — nothing to dossier.`);
  }
  const profile = vault.getProfile();
  const evidence = vault.getEvidenceForRecord(record.id);
  // getAuditLog is newest-first; reverse into chronological chain order.
  const audit = vault.getAuditLog().filter((e) => e.broker_id === spec.id).reverse();
  const chain = vault.verifyLedgerChain();

  const sections: DossierSection[] = [
    {
      kind: 'exposure',
      title: 'Initial exposure',
      ...(record.found_at !== undefined ? { at: record.found_at } : {}),
      lines: evidenceLines(
        evidence.filter((e) => e.kind === 'before_scan'),
        record.found_at,
      ),
    },
    {
      kind: 'submission',
      title: 'Opt-out submission receipt',
      ...(record.submitted_at !== undefined ? { at: record.submitted_at } : {}),
      lines: evidenceLines(
        evidence.filter((e) => e.kind === 'after_submit'),
        record.submitted_at,
      ),
    },
    {
      kind: 'audit',
      title: 'Audit history (chronological)',
      lines: audit.map((e) => `${new Date(e.timestamp).toISOString()} ${e.action}${e.details ? `: ${e.details}` : ''}`),
    },
    {
      kind: 'chain',
      title: 'Hash-chain verification',
      lines: [
        `Verified: ${chain.ok ? 'OK' : `BROKEN at entry ${chain.firstBrokenId ?? 'unknown'}`}`,
        `Entries: ${chain.entries.length}`,
        `Tip hash: ${chain.tipHash}`,
      ],
    },
  ];

  const notice = generateLegalNotice({ spec, record, profile, now });
  if (notice !== null) {
    sections.push({ kind: 'notice', title: 'Statutory notice', lines: [notice] });
  }

  return {
    brokerId: spec.id,
    brokerName: spec.name,
    generatedAt: now,
    chainOk: chain.ok,
    tipHash: chain.tipHash,
    sections,
  };
}

function escapeHtml(s: string): string {
  const map: Record<string, string> = { '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' };
  return s.replace(/[&<>"]/g, (c) => map[c] ?? c);
}

/** Renders the model to a standalone HTML document for PDF conversion. */
export function renderDossierHtml(model: DossierModel): string {
  const sections = model.sections
    .map(
      (s) =>
        `<section><h2>${escapeHtml(s.title)}</h2><ul>${s.lines
          .map((l) => `<li>${escapeHtml(l)}</li>`)
          .join('')}</ul></section>`,
    )
    .join('\n');
  return (
    '<!DOCTYPE html><html><head><meta charset="utf-8"><title>Legal Evidence Dossier</title></head><body>' +
    `<h1>${escapeHtml(model.brokerName)} — Legal Evidence Dossier</h1>` +
    `<p>Generated: ${isoDate(model.generatedAt)} · Tip hash: ${escapeHtml(model.tipHash)}</p>` +
    `${sections}</body></html>`
  );
}
