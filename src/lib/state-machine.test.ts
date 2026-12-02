import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import type { BrokerRecord, EvidenceItem, RecordState } from '../types/ghostledger';
import {
  InvalidTransitionError,
  MissingConfirmationEvidenceError,
  ProbeRecordPresentError,
  assertValidTransition,
  canTransition,
  isRecheckDue,
  nextRecheckAt,
  resolveScanTarget,
  validateConfirmationEvidence,
} from './state-machine';

const ALL_STATES: RecordState[] = [
  'not_scanned',
  'not_found',
  'found',
  'submitted',
  'awaiting_email',
  'confirmed_removed',
  'reappeared',
];

const SUBMITTED_AT = 1_700_000_000_000;

function record(overrides: Partial<BrokerRecord> = {}): BrokerRecord {
  return {
    broker_id: 'broker-test',
    state: 'submitted',
    profile_url: 'https://broker.test/profile/ada',
    submitted_at: SUBMITTED_AT,
    confirmed_at: null,
    recheck_due: null,
    last_checked_at: null,
    updated_at: SUBMITTED_AT,
    evidence: [],
    ...overrides,
  };
}

function evidence(overrides: Partial<EvidenceItem> = {}): EvidenceItem {
  return {
    id: 'ev-1',
    broker_id: 'broker-test',
    kind: 'after_submit',
    origin: 'uploaded_screenshot',
    file_name: 'capture.png',
    mime_type: 'image/png',
    data_url: 'data:image/png;base64,AAAA',
    sha256: 'a'.repeat(64),
    taken_at: SUBMITTED_AT + 60_000,
    note: 'post-submission capture',
    ...overrides,
  };
}

/** Assert that moving `record` to confirmed_removed is refused, whatever evidence is offered. */
function rejectsConfirmation(rec: BrokerRecord, candidate?: EvidenceItem): void {
  assert.throws(
    () => assertValidTransition(rec, 'confirmed_removed', candidate),
    (err: unknown) =>
      err instanceof MissingConfirmationEvidenceError ||
      err instanceof InvalidTransitionError,
    'confirmed_removed must be refused'
  );
}

describe('confirmed_removed evidence gate', () => {
  it('rejects a record with no evidence at all', () => {
    rejectsConfirmation(record());
  });

  it('rejects evidence that is not an after_submit capture', () => {
    rejectsConfirmation(record(), evidence({ kind: 'scan_found' }));
    rejectsConfirmation(record({ evidence: [evidence({ kind: 'recheck' })] }));
  });

  it('rejects a SHA-256 digest that is not exactly 64 hex chars', () => {
    rejectsConfirmation(record(), evidence({ sha256: 'a'.repeat(63) }));
    rejectsConfirmation(record(), evidence({ sha256: 'a'.repeat(65) }));
    rejectsConfirmation(record({ evidence: [evidence({ sha256: 'b'.repeat(63) })] }));
  });

  it('rejects an empty data_url (no on-disk capture)', () => {
    rejectsConfirmation(record(), evidence({ data_url: '' }));
    rejectsConfirmation(record({ evidence: [evidence({ data_url: '' })] }));
  });

  it('rejects a capture taken before the submission it claims to prove', () => {
    rejectsConfirmation(
      record(),
      evidence({ taken_at: SUBMITTED_AT - 1 })
    );
    // taken_at exactly at submission is the boundary and stays allowed (covered below).
  });

  it('rejects an unlinkable capture when submitted_at was never recorded', () => {
    // Without submitted_at there is no ordering to prove the capture post-dates the request.
    rejectsConfirmation(record({ submitted_at: null }), evidence());
    rejectsConfirmation(
      record({ submitted_at: null, evidence: [evidence()] })
    );
  });

  it('accepts an after_submit capture at or after submission', () => {
    assertValidTransition(record(), 'confirmed_removed', evidence({ taken_at: SUBMITTED_AT }));
    assertValidTransition(
      record(),
      'confirmed_removed',
      evidence({ taken_at: SUBMITTED_AT + 86_400_000 })
    );
    // Already-stored evidence (no candidate passed) counts too.
    assertValidTransition(record({ evidence: [evidence()] }), 'confirmed_removed');
  });

  it('exposes the accepted candidate through validateConfirmationEvidence', () => {
    const candidate = evidence();
    const accepted = validateConfirmationEvidence(record(), [evidence({ kind: 'recheck' }), candidate]);
    assert.equal(accepted, candidate, 'the newest valid after_submit capture wins');
    assert.equal(validateConfirmationEvidence(record(), []), null);
  });
});

describe('independent probe gate', () => {
  it('blocks confirmed_removed when a post-submission probe still sees the record', () => {
    const rec = record({
      evidence: [evidence()],
      last_probe: { at: SUBMITTED_AT + 1_000, record_present: true },
    });
    assert.throws(
      () => assertValidTransition(rec, 'confirmed_removed'),
      ProbeRecordPresentError,
      'an uploaded screenshot cannot override the probe'
    );
    // A fresh candidate screenshot does not help either.
    assert.throws(
      () => assertValidTransition(rec, 'confirmed_removed', evidence({ taken_at: SUBMITTED_AT + 5_000 })),
      ProbeRecordPresentError
    );
  });

  it('ignores a probe taken before the submission it would contradict', () => {
    const rec = record({
      evidence: [evidence()],
      last_probe: { at: SUBMITTED_AT - 1, record_present: true },
    });
    assertValidTransition(rec, 'confirmed_removed');
  });

  it('allows confirmation when the latest probe reports absence', () => {
    const rec = record({
      evidence: [evidence()],
      last_probe: { at: SUBMITTED_AT + 1_000, record_present: false },
    });
    assertValidTransition(rec, 'confirmed_removed');
  });

  it('does not block when no probe has ever run', () => {
    assertValidTransition(record({ evidence: [evidence()] }), 'confirmed_removed');
  });
});

describe('transition matrix', () => {
  it('throws InvalidTransitionError for every pair outside ALLOWED_TRANSITIONS', () => {
    // Exhaustive 7x7 sweep: the table is the specification, so the test walks it rather
    // than restating a handful of pairs.
    const allowed = new Map<RecordState, Set<RecordState>>();
    allowed.set('not_scanned', new Set(['not_found', 'found']));
    allowed.set('not_found', new Set(['found']));
    allowed.set('found', new Set(['not_found', 'submitted', 'awaiting_email']));
    allowed.set(
      'submitted',
      new Set(['submitted', 'awaiting_email', 'confirmed_removed', 'reappeared'])
    );
    allowed.set(
      'awaiting_email',
      new Set(['submitted', 'awaiting_email', 'confirmed_removed', 'reappeared'])
    );
    allowed.set(
      'confirmed_removed',
      new Set(['not_found', 'confirmed_removed', 'reappeared'])
    );
    allowed.set(
      'reappeared',
      new Set(['not_found', 'submitted', 'reappeared', 'awaiting_email'])
    );

    for (const from of ALL_STATES) {
      for (const to of ALL_STATES) {
        const expectAllowed = allowed.get(from)!.has(to);
        assert.equal(
          canTransition(from, to),
          expectAllowed,
          `canTransition(${from}, ${to}) must be ${expectAllowed}`
        );
        if (expectAllowed) continue;
        assert.throws(
          () => assertValidTransition(record({ state: from }), to),
          InvalidTransitionError,
          `${from} -> ${to} must throw InvalidTransitionError`
        );
      }
    }
  });

  it('allows the submitted -> submitted self-loop without demanding new evidence', () => {
    assert.equal(canTransition('submitted', 'submitted'), true);
    assertValidTransition(record({ state: 'submitted' }), 'submitted');
  });

  it('forbids not_scanned -> confirmed_removed outright, ahead of the evidence gate', () => {
    assert.throws(
      () =>
        assertValidTransition(
          record({ state: 'not_scanned', submitted_at: null, evidence: [] }),
          'confirmed_removed',
          evidence()
        ),
      InvalidTransitionError,
      'an unscanned record can never jump straight to confirmed_removed'
    );
  });

  it('forbids found -> confirmed_removed (submission must happen first)', () => {
    assert.throws(
      () => assertValidTransition(record({ state: 'found' }), 'confirmed_removed', evidence()),
      InvalidTransitionError
    );
  });
});

describe('opt-out default (email-verify brokers)', () => {
  it('lands awaiting_email directly from active exposure', () => {
    // The opt-out modal defaults email-verify brokers to awaiting_email; both
    // exposure states must accept it or completion throws mid-flow.
    assert.equal(canTransition('found', 'awaiting_email'), true);
    assert.equal(canTransition('reappeared', 'awaiting_email'), true);
    assertValidTransition(record({ state: 'found' }), 'awaiting_email');
    assertValidTransition(record({ state: 'reappeared' }), 'awaiting_email');
  });
});

describe('resolveScanTarget', () => {
  // The decision table is the specification: what a scan/recheck does per state.
  const table: Array<{ state: RecordState; found: boolean; target: RecordState | null }> = [
    { state: 'not_scanned', found: true, target: 'found' },
    { state: 'not_scanned', found: false, target: 'not_found' },
    { state: 'not_found', found: true, target: 'found' },
    { state: 'not_found', found: false, target: null },
    { state: 'found', found: true, target: null },
    { state: 'found', found: false, target: 'not_found' },
    { state: 'submitted', found: true, target: null },
    { state: 'submitted', found: false, target: null },
    { state: 'awaiting_email', found: true, target: null },
    { state: 'awaiting_email', found: false, target: null },
    { state: 'confirmed_removed', found: true, target: 'reappeared' },
    { state: 'confirmed_removed', found: false, target: null },
    { state: 'reappeared', found: true, target: null },
    { state: 'reappeared', found: false, target: 'not_found' },
  ];

  for (const { state, found, target } of table) {
    it(`${state} + listing ${found ? 'found' : 'clean'} -> ${target ?? 'unchanged'}`, () => {
      assert.equal(resolveScanTarget(state, found), target);
    });
  }

  it('never proposes a transition the matrix forbids', () => {
    // The invariant that killed the original resolver: self-loops and phantom
    // reappeared hops from in-flight submissions are all matrix-invalid.
    for (const state of ALL_STATES) {
      for (const found of [true, false]) {
        const target = resolveScanTarget(state, found);
        if (target === null) continue;
        assert.equal(
          canTransition(state, target),
          true,
          `resolveScanTarget(${state}, ${found}) = ${target} must be matrix-valid`
        );
      }
    }
  });
});

describe('nextRecheckAt (zero-PII digest timestamp)', () => {
  const ELIGIBLE: RecordState[] = ['submitted', 'awaiting_email', 'confirmed_removed', 'reappeared'];

  it('returns the earliest recheck_due across eligible records', () => {
    const records: Record<string, BrokerRecord> = {
      a: record({ broker_id: 'a', state: 'confirmed_removed', recheck_due: 9_000 }),
      b: record({ broker_id: 'b', state: 'submitted', recheck_due: 5_000 }),
      c: record({ broker_id: 'c', state: 'awaiting_email', recheck_due: 7_000 }),
    };
    assert.equal(nextRecheckAt(records), 5_000, 'min across eligible records');
  });

  it('mirrors the isRecheckDue state filter exactly (any eligible state counts)', () => {
    for (const state of ELIGIBLE) {
      const records = { a: record({ state, recheck_due: 4_242 }) };
      assert.equal(nextRecheckAt(records), 4_242, `${state} must be eligible`);
      assert.equal(
        isRecheckDue(records.a, 4_242),
        true,
        `${state} must also be isRecheckDue at its own due time`
      );
    }
  });

  it('ignores records in ineligible states even when a stray recheck_due is set', () => {
    for (const state of ['not_scanned', 'not_found', 'found'] as RecordState[]) {
      const records = { a: record({ state, recheck_due: 1_234 }) };
      assert.equal(nextRecheckAt(records), null, `${state} must never schedule a digest`);
      assert.equal(isRecheckDue(records.a, 9_999_999), false, `${state} is never recheck-due`);
    }
  });

  it('returns null when nothing is scheduled', () => {
    assert.equal(nextRecheckAt({}), null, 'empty vault');
    assert.equal(
      nextRecheckAt({ a: record({ state: 'submitted', recheck_due: null }) }),
      null,
      'no due date set'
    );
  });

  it('surfaces an already-overdue timestamp — that past integer is what fires the digest', () => {
    assert.equal(
      nextRecheckAt({ a: record({ state: 'submitted', recheck_due: 1_000 }) }),
      1_000,
      'past-due rechecks must not be filtered out'
    );
  });
});
