import { describe, it, expect } from 'vitest';
import type { RecordState } from '../schemas/record.js';
import {
  canTransition,
  transitionState,
  InvalidTransitionError,
  MissingConfirmationEvidenceError,
  resolveScanTarget,
  getStatusBadge,
  type ConfirmationEvidence,
  type ScanListing,
} from '../state-machine.js';

/** Syntactically valid evidence — core validates format/ordering only;
 *  the vault is responsible for re-hashing the real file on disk. */
function validConfirmation(): ConfirmationEvidence {
  return {
    sha256: 'a3f9c1d2e4b5a69788695a4b3c2d1e0f1a2b3c4d5e6f708192a3b4c5d6e7f809',
    takenAt: 2_000,
    submittedAt: 1_000,
  };
}

describe('State Machine Transitions', () => {
  it('allows valid initial transitions from null', () => {
    expect(canTransition(null, 'not_found')).toBe(true);
    expect(canTransition(null, 'found')).toBe(true);
    expect(canTransition(null, 'submitted')).toBe(false);
    expect(canTransition(null, 'reappeared')).toBe(false);
  });

  it('transitions found -> submitted -> awaiting_email -> confirmed_removed', () => {
    const t1 = transitionState('found', 'submitted');
    expect(t1.state).toBe('submitted');

    const t2 = transitionState('submitted', 'awaiting_email');
    expect(t2.state).toBe('awaiting_email');

    const t3 = transitionState('awaiting_email', 'confirmed_removed', undefined, validConfirmation());
    expect(t3.state).toBe('confirmed_removed');
  });

  it('transitions confirmed_removed -> reappeared on recheck', () => {
    const t = transitionState('confirmed_removed', 'reappeared');
    expect(t.state).toBe('reappeared');
  });

  it('transitions submitted -> reappeared on recheck', () => {
    const t = transitionState('submitted', 'reappeared');
    expect(t.state).toBe('reappeared');
  });

  it('transitions awaiting_email -> reappeared on recheck', () => {
    const t = transitionState('awaiting_email', 'reappeared');
    expect(t.state).toBe('reappeared');
  });

  it('rejects invalid direct transitions', () => {
    expect(() => transitionState('not_found', 'confirmed_removed')).toThrow(InvalidTransitionError);
    expect(() => transitionState('found', 'confirmed_removed')).toThrow(InvalidTransitionError);
  });

  // ─── Confirmation-evidence gate (hard invariant) ───────────────────────────

  it('rejects -> confirmed_removed when no confirmation evidence is supplied', () => {
    expect(() => transitionState('awaiting_email', 'confirmed_removed')).toThrow(
      MissingConfirmationEvidenceError,
    );
    expect(() => transitionState('submitted', 'confirmed_removed')).toThrow(
      MissingConfirmationEvidenceError,
    );
  });

  it('rejects confirmation evidence with a malformed or null sha256', () => {
    expect(() =>
      transitionState('awaiting_email', 'confirmed_removed', undefined, {
        sha256: 'not-a-hash',
        takenAt: 2_000,
        submittedAt: 1_000,
      }),
    ).toThrow(MissingConfirmationEvidenceError);

    // Legacy rows carry a null hash — never trusted as proof.
    expect(() =>
      transitionState(
        'awaiting_email',
        'confirmed_removed',
        undefined,
        { sha256: null, takenAt: 2_000, submittedAt: 1_000 } as unknown as ConfirmationEvidence,
      ),
    ).toThrow(MissingConfirmationEvidenceError);
  });

  it('rejects stale confirmation evidence (screenshot predates submission)', () => {
    expect(() =>
      transitionState('awaiting_email', 'confirmed_removed', undefined, {
        sha256: 'a3f9c1d2e4b5a69788695a4b3c2d1e0f1a2b3c4d5e6f708192a3b4c5d6e7f809',
        takenAt: 500,
        submittedAt: 1_000,
      }),
    ).toThrow(MissingConfirmationEvidenceError);
  });

  it('accepts -> confirmed_removed with valid confirmation evidence', () => {
    expect(
      transitionState('submitted', 'confirmed_removed', undefined, validConfirmation()).state,
    ).toBe('confirmed_removed');
    expect(
      transitionState('awaiting_email', 'confirmed_removed', 'email link clicked', validConfirmation())
        .state,
    ).toBe('confirmed_removed');
  });

  it('returns valid status badges for all states', () => {
    const states = ['not_found', 'found', 'submitted', 'awaiting_email', 'confirmed_removed', 'reappeared'] as const;
    for (const s of states) {
      const badge = getStatusBadge(s);
      expect(badge.label).toBeDefined();
      expect(badge.color).toBeDefined();
      expect(badge.description).toBeDefined();
    }
  });
});

describe('resolveScanTarget (recheck classification)', () => {
  // null = no state transition; attach recheck evidence + audit note only.
  const table: Array<readonly [RecordState | null, ScanListing, RecordState | null]> = [
    // Initial classification creates the record either way.
    [null, 'found', 'found'],
    [null, 'not_found', 'not_found'],
    // not_found broker
    ['not_found', 'found', 'found'],
    ['not_found', 'not_found', null],
    // found broker — existing behavior kept
    ['found', 'found', null],
    ['found', 'not_found', 'not_found'],
    // In-flight / removed brokers: listing still present -> reappeared (NEW)
    ['submitted', 'found', 'reappeared'],
    ['awaiting_email', 'found', 'reappeared'],
    ['confirmed_removed', 'found', 'reappeared'],
    // In-flight / removed brokers: clean recheck -> state unchanged (never
    // silently overwrite history)
    ['submitted', 'not_found', null],
    ['awaiting_email', 'not_found', null],
    ['confirmed_removed', 'not_found', null],
    // Already reappeared — no transition either way
    ['reappeared', 'found', null],
    ['reappeared', 'not_found', null],
  ];

  it.each(table)(
    'current=%s listing=%s -> %s',
    (current, listing, expected) => {
      expect(resolveScanTarget(current, listing)).toBe(expected);
    },
  );

  it('reappeared edge is structurally valid for in-flight states', () => {
    expect(canTransition('submitted', 'reappeared')).toBe(true);
    expect(canTransition('awaiting_email', 'reappeared')).toBe(true);
  });
});
