import type { BrokerRecord } from '../types/ghostledger';

export interface CaseMarks {
  /** The user says they submitted an opt-out. */
  claimed: boolean;
  /** A user-supplied confirmation artifact exists. */
  evidenced: boolean;
  /** An automated probe observed the broker after submission. */
  verified: boolean;
}

/**
 * Three separable marks, never one tick. A screenshot proves the user claimed
 * something; only a probe proves the broker agreed. Collapsing them is how
 * "I uploaded a receipt" quietly becomes "the listing is gone".
 */
export function caseMarks(record: BrokerRecord): CaseMarks {
  const submittedAt = record.submitted_at;
  return {
    claimed: submittedAt !== null,
    evidenced: record.evidence.some((item) => item.kind === 'after_submit'),
    verified: record.evidence.some(
      (item) =>
        item.source === 'probe_verified' &&
        submittedAt !== null &&
        item.taken_at >= submittedAt
    ),
  };
}
