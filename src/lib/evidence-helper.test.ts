import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import type { BrokerRecord, EvidenceItem, VaultData } from '../types/ghostledger';
import { EVIDENCE_ORIGIN_LABELS, normalizeEvidenceOrigins } from './evidence-helper';

const T0 = 1_700_000_000_000;

function item(id: string, origin?: EvidenceItem['origin']): EvidenceItem {
  return {
    id,
    broker_id: 'broker-alpha',
    kind: 'after_submit',
    origin: origin as EvidenceItem['origin'],
    file_name: `${id}.png`,
    mime_type: 'image/png',
    data_url: 'data:image/png;base64,AAAA',
    sha256: id.padEnd(64, '0'),
    taken_at: T0,
    note: '',
  };
}

function vault(evidence: EvidenceItem[]): VaultData {
  const record: BrokerRecord = {
    broker_id: 'broker-alpha',
    state: 'submitted',
    profile_url: '',
    submitted_at: T0,
    confirmed_at: null,
    recheck_due: null,
    last_checked_at: null,
    updated_at: T0,
    evidence,
  };
  return { schema_version: 5, created_at: T0, profile: null, records: { 'broker-alpha': record }, audit_log: [] };
}

describe('normalizeEvidenceOrigins', () => {
  it('defaults pre-v6 evidence to the weakest claim and leaves tagged evidence alone', () => {
    const legacy = vault([item('legacy-1'), item('captured-1', 'extension_capture')]);
    const out = normalizeEvidenceOrigins(legacy);
    assert.equal(out.records['broker-alpha'].evidence[0].origin, 'self_attested_receipt');
    assert.equal(out.records['broker-alpha'].evidence[1].origin, 'extension_capture');
    assert.equal(out.schema_version, 5, 'origin normalization is not a schema migration');
  });

  it('returns the same vault object when every artifact is already tagged', () => {
    const tagged = vault([item('captured-1', 'extension_capture')]);
    assert.equal(normalizeEvidenceOrigins(tagged), tagged);
  });
});

describe('EVIDENCE_ORIGIN_LABELS', () => {
  it('names every origin distinctly so no badge can be mistaken for another', () => {
    const labels = Object.values(EVIDENCE_ORIGIN_LABELS);
    assert.equal(labels.length, new Set(labels).size);
    assert.equal(labels.length, 3);
  });
});
