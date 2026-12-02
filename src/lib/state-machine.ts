import type { BrokerRecord, EvidenceItem, RecordState } from '../types/ghostledger';

export class MissingConfirmationEvidenceError extends Error {
  readonly code = 'MISSING_CONFIRMATION_EVIDENCE';
  constructor(message: string) {
    super(message);
    this.name = 'MissingConfirmationEvidenceError';
  }
}

export class InvalidTransitionError extends Error {
  readonly code = 'INVALID_STATE_TRANSITION';
  constructor(from: RecordState, to: RecordState) {
    super(`Invalid broker transition from "${from}" to "${to}".`);
    this.name = 'InvalidTransitionError';
  }
}

export class ProbeRecordPresentError extends Error {
  readonly code = 'PROBE_RECORD_PRESENT';
  constructor(at: number) {
    super(
      `Cannot mark confirmed_removed: an automated probe at ${new Date(at).toISOString()} still found the record. ` +
        'A screenshot cannot override an independent observation.'
    );
    this.name = 'ProbeRecordPresentError';
  }
}

const ALLOWED_TRANSITIONS: Record<RecordState, RecordState[]> = {
  not_scanned: ['not_found', 'found'],
  not_found: ['found'],
  // An opt-out on an email-verify broker lands in awaiting_email directly from the
  // active-exposure states (the modal's honest default) — no phantom submitted hop.
  found: ['not_found', 'submitted', 'awaiting_email'],
  submitted: ['submitted', 'awaiting_email', 'confirmed_removed', 'reappeared'],
  awaiting_email: ['submitted', 'awaiting_email', 'confirmed_removed', 'reappeared'],
  confirmed_removed: ['not_found', 'confirmed_removed', 'reappeared'],
  reappeared: ['not_found', 'submitted', 'reappeared', 'awaiting_email'],
};

export function canTransition(from: RecordState, to: RecordState): boolean {
  return ALLOWED_TRANSITIONS[from].includes(to);
}

export function validateConfirmationEvidence(
  record: BrokerRecord,
  evidence: EvidenceItem[]
): EvidenceItem | null {
  const submittedAt = record.submitted_at;
  // No submission timestamp means no ordering constraint: a capture cannot be shown to
  // post-date a request we never recorded, so the evidence is unlinkable and worthless.
  if (submittedAt === null) return null;
  for (let i = evidence.length - 1; i >= 0; i -= 1) {
    const item = evidence[i];
    if (
      item.kind === 'after_submit' &&
      item.sha256.length === 64 &&
      Boolean(item.data_url) &&
      item.taken_at >= submittedAt
    ) {
      return item;
    }
  }
  return null;
}

export function assertValidTransition(
  record: BrokerRecord,
  targetState: RecordState,
  candidateEvidence?: EvidenceItem
): void {
  if (!canTransition(record.state, targetState)) {
    throw new InvalidTransitionError(record.state, targetState);
  }

  if (targetState === 'confirmed_removed') {
    // An independent probe outranks any upload: if it saw the record after the
    // request was submitted, the removal claim is false until a later probe says
    // otherwise. A probe from before submission is stale and does not block.
    const probe = record.last_probe;
    if (
      probe?.record_present &&
      (record.submitted_at === null || probe.at >= record.submitted_at)
    ) {
      throw new ProbeRecordPresentError(probe.at);
    }

    const pool = candidateEvidence ? [...record.evidence, candidateEvidence] : record.evidence;
    const valid = validateConfirmationEvidence(record, pool);
    if (!valid) {
      throw new MissingConfirmationEvidenceError(
        'Cannot mark confirmed_removed without an on-disk after_submit evidence capture with a valid SHA-256 digest taken at or after submission.'
      );
    }
  }
}

export function resolveScanTarget(
  currentState: RecordState,
  listingFound: boolean
): RecordState | null {
  if (currentState === 'not_scanned') return listingFound ? 'found' : 'not_found';
  if (currentState === 'not_found') return listingFound ? 'found' : null;
  if (currentState === 'found') return listingFound ? null : 'not_found';
  // Opt-out in flight: a recheck never changes the submission state — removal proof
  // is a separate, evidence-gated confirmation step.
  if (currentState === 'submitted' || currentState === 'awaiting_email') return null;
  // confirmed_removed: re-finding the listing is a reappearance.
  if (currentState === 'confirmed_removed') return listingFound ? 'reappeared' : null;
  // reappeared: still gone counts as clean again.
  if (currentState === 'reappeared') return listingFound ? null : 'not_found';
  return null;
}

/**
 * States whose recheck_due date can ever become due. Shared by isRecheckDue
 * and nextRecheckAt so the digest timestamp can never disagree with the
 * dashboard's own "recheck due" logic.
 */
const RECHECK_ELIGIBLE_STATES = new Set<RecordState>([
  'submitted',
  'awaiting_email',
  'confirmed_removed',
  'reappeared',
]);

export function isRecheckDue(record: BrokerRecord, now = Date.now()): boolean {
  if (record.recheck_due === null) return false;
  if (!RECHECK_ELIGIBLE_STATES.has(record.state)) return false;
  return now >= record.recheck_due;
}

/**
 * Earliest scheduled recheck across the vault as a bare integer epoch (ms), or
 * null when nothing is scheduled. This is the only value that ever crosses to
 * the server for digest scheduling — zero broker ids, zero names, zero counts
 * (Stage 2.6 Wave B zero-knowledge boundary).
 */
export function nextRecheckAt(records: Record<string, BrokerRecord>): number | null {
  let earliest: number | null = null;
  for (const record of Object.values(records)) {
    if (record.recheck_due === null) continue;
    if (!RECHECK_ELIGIBLE_STATES.has(record.state)) continue;
    if (earliest === null || record.recheck_due < earliest) earliest = record.recheck_due;
  }
  return earliest;
}

export function formatStateLabel(state: RecordState): string {
  switch (state) {
    case 'not_scanned':
      return 'Not scanned';
    case 'not_found':
      return 'Not found';
    case 'found':
      return 'Exposure found';
    case 'submitted':
      return 'Opt-out submitted';
    case 'awaiting_email':
      return 'Awaiting email';
    case 'confirmed_removed':
      return 'Confirmed removed';
    case 'reappeared':
      return 'Reappeared';
  }
}
