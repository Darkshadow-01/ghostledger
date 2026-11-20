/**
 * State Machine for GhostLedger Removal Lifecycle.
 *
 * All transitions are explicit, typed, and validated.
 * Direct modification of state in the database without going through
 * validateTransition() is strictly prohibited by AGENTS.md.
 */

import { RecordState } from './schemas/record.js';

export class InvalidTransitionError extends Error {
  public readonly fromState: RecordState | null;
  public readonly toState: RecordState;
  public readonly reason: string;

  constructor(fromState: RecordState | null, toState: RecordState, reason: string) {
    super(`Invalid transition from '${fromState ?? 'none'}' to '${toState}': ${reason}`);
    this.name = 'InvalidTransitionError';
    this.fromState = fromState;
    this.toState = toState;
    this.reason = reason;
  }
}

/**
 * Hard invariant: `confirmed_removed` is rejected unless accompanied by
 * valid local post-submission evidence (after-screenshot hash + timestamps).
 */
export class MissingConfirmationEvidenceError extends Error {
  public readonly fromState: RecordState | null;
  public readonly reason: string;

  constructor(fromState: RecordState | null, reason: string) {
    super(`'${fromState ?? 'none'}' -> 'confirmed_removed' rejected: ${reason}`);
    this.name = 'MissingConfirmationEvidenceError';
    this.fromState = fromState;
    this.reason = reason;
  }
}

/** Proof required to enter `confirmed_removed`. */
export interface ConfirmationEvidence {
  /** sha256 of the on-disk after-submit screenshot (64 hex chars, lowercase). */
  sha256: string;
  /** When the screenshot was taken (ms epoch). */
  takenAt: number;
  /** When the opt-out was submitted (ms epoch). Screenshot must be >= this. */
  submittedAt: number;
}

/**
 * Valid transitions map:
 * fromState -> Set of valid toStates
 */
const VALID_TRANSITIONS: Record<RecordState, readonly RecordState[]> = {
  not_found: ['found'],
  found: ['submitted', 'not_found'],
  submitted: ['awaiting_email', 'confirmed_removed', 'reappeared'],
  awaiting_email: ['confirmed_removed', 'submitted', 'reappeared'],
  confirmed_removed: ['reappeared', 'not_found'],
  reappeared: ['submitted', 'not_found'],
};

/**
 * Checks if a transition from `fromState` to `toState` is allowed.
 * If `fromState` is null, allows initial states 'not_found' or 'found'.
 */
export function canTransition(fromState: RecordState | null, toState: RecordState): boolean {
  if (fromState === null) {
    return toState === 'not_found' || toState === 'found';
  }
  if (fromState === toState) {
    return true; // No-op idempotent transitions are permitted
  }
  return VALID_TRANSITIONS[fromState]?.includes(toState) ?? false;
}

/**
 * Validates and returns the new state or throws.
 *
 * `confirmed_removed` additionally requires valid confirmation evidence —
 * this is the only write path that may ever produce that state.
 */
export function transitionState(
  currentState: RecordState | null,
  nextState: RecordState,
  contextNotes?: string,
  confirmation?: ConfirmationEvidence,
): { state: RecordState; transitionedAt: number; notes?: string | undefined } {
  if (!canTransition(currentState, nextState)) {
    throw new InvalidTransitionError(
      currentState,
      nextState,
      `State '${currentState}' cannot transition to '${nextState}'`,
    );
  }

  if (nextState === 'confirmed_removed') {
    assertConfirmationEvidence(currentState, confirmation);
  }

  const result: { state: RecordState; transitionedAt: number; notes?: string | undefined } = {
    state: nextState,
    transitionedAt: Date.now(),
  };

  if (contextNotes !== undefined) {
    result.notes = contextNotes;
  }

  return result;
}

/** Throws MissingConfirmationEvidenceError unless the proof is complete and consistent. */
function assertConfirmationEvidence(
  fromState: RecordState | null,
  confirmation: ConfirmationEvidence | undefined,
): void {
  if (!confirmation) {
    throw new MissingConfirmationEvidenceError(
      fromState,
      'no confirmation evidence supplied — an after-submit screenshot with hash and timestamps is required.',
    );
  }
  if (!/^[0-9a-f]{64}$/.test(confirmation.sha256)) {
    throw new MissingConfirmationEvidenceError(
      fromState,
      'confirmation evidence has no valid sha256 hash.',
    );
  }
  if (!Number.isInteger(confirmation.takenAt) || !Number.isInteger(confirmation.submittedAt)) {
    throw new MissingConfirmationEvidenceError(
      fromState,
      'confirmation evidence timestamps are missing or malformed.',
    );
  }
  if (confirmation.takenAt < confirmation.submittedAt) {
    throw new MissingConfirmationEvidenceError(
      fromState,
      'after-screenshot predates the submission — evidence must be taken at or after submit time.',
    );
  }
}

/** Listing state observed by a scan. */
export type ScanListing = 'found' | 'not_found';

/**
 * Recheck classification: decides whether a re-scan should move the record.
 *
 * Returns `null` when state must NOT change (attach recheck evidence and an
 * audit note instead) — history is never silently overwritten:
 * - in-flight/removed broker with a clean recheck -> state unchanged;
 * - already-reappeared broker -> unchanged either way;
 * - found broker still found -> unchanged.
 */
export function resolveScanTarget(
  currentState: RecordState | null,
  listing: ScanListing,
): RecordState | null {
  if (currentState === null) {
    // Initial classification creates the record either way.
    return listing;
  }
  if (listing === 'found') {
    switch (currentState) {
      case 'not_found':
        return 'found';
      case 'found':
        return null;
      case 'submitted':
      case 'awaiting_email':
      case 'confirmed_removed':
        return 'reappeared';
      case 'reappeared':
        return null;
    }
  }
  // listing === 'not_found'
  switch (currentState) {
    case 'not_found':
      return null;
    case 'found':
      return 'not_found';
    case 'submitted':
    case 'awaiting_email':
    case 'confirmed_removed':
    case 'reappeared':
      return null;
  }
}

/**
 * Returns human-readable status badge metadata for UI display.
 */
export function getStatusBadge(state: RecordState): {
  label: string;
  color: 'gray' | 'red' | 'amber' | 'blue' | 'green';
  description: string;
} {
  switch (state) {
    case 'not_found':
      return {
        label: 'Clean',
        color: 'gray',
        description: 'No listing detected on broker search.',
      };
    case 'found':
      return {
        label: 'Exposed',
        color: 'red',
        description: 'Listing actively present on broker. Opt-out needed.',
      };
    case 'submitted':
      return {
        label: 'Submitted',
        color: 'amber',
        description: 'Removal request submitted to broker.',
      };
    case 'awaiting_email':
      return {
        label: 'Verify Email',
        color: 'blue',
        description: 'Awaiting user confirmation via emailed link.',
      };
    case 'confirmed_removed':
      return {
        label: 'Removed',
        color: 'green',
        description: 'Removal verified and confirmed via before/after evidence.',
      };
    case 'reappeared':
      return {
        label: 'Reappeared',
        color: 'red',
        description: 'Listing previously removed has been rediscovered.',
      };
  }
}
