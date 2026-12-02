import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import type { BrokerRecord, EvidenceItem } from '../types/ghostledger';
import { caseMarks } from './case-marks';

const SUBMITTED = 1_700_000_000_000;

function record(overrides: Partial<BrokerRecord> = {}): BrokerRecord {
  return {
    broker_id: 'broker-test',
    state: 'submitted',
    profile_url: 'https://broker.test/p',
    submitted_at: SUBMITTED,
    confirmed_at: null,
    recheck_due: null,
    last_checked_at: null,
    updated_at: SUBMITTED,
    evidence: [],
    ...overrides,
  };
}

function item(overrides: Partial<EvidenceItem> = {}): EvidenceItem {
  return {
    id: 'ev',
    broker_id: 'broker-test',
    kind: 'after_submit',
    origin: 'uploaded_screenshot',
    source: 'user_attested',
    file_name: 'a.png',
    mime_type: 'image/png',
    data_url: 'data:image/png;base64,AAAA',
    sha256: 'a'.repeat(64),
    taken_at: SUBMITTED + 1_000,
    note: '',
    ...overrides,
  };
}

describe('caseMarks', () => {
  it('reports nothing for an untouched record', () => {
    assert.deepEqual(caseMarks(record({ submitted_at: null })), {
      claimed: false,
      evidenced: false,
      verified: false,
    });
  });

  it('keeps an uploaded screenshot as evidenced only', () => {
    const marks = caseMarks(record({ evidence: [item()] }));
    assert.deepEqual(marks, { claimed: true, evidenced: true, verified: false });
  });

  it('marks verified only for a probe after submission', () => {
    const marks = caseMarks(
      record({
        evidence: [
          item(),
          item({ id: 'probe', kind: 'recheck', origin: 'extension_capture', source: 'probe_verified' }),
        ],
      })
    );
    assert.deepEqual(marks, { claimed: true, evidenced: true, verified: true });
  });

  it('does not verify with a probe from before the submission', () => {
    const marks = caseMarks(
      record({
        evidence: [
          item({
            kind: 'recheck',
            origin: 'extension_capture',
            source: 'probe_verified',
            taken_at: SUBMITTED - 1,
          }),
        ],
      })
    );
    assert.equal(marks.verified, false);
  });
});
