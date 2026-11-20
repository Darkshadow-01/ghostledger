/**
 * Recheck scheduling — pure time math, zero I/O.
 * Every scan commit persists a fresh deadline (recheck days from the commit
 * time); the due-for-recheck UI reads it through isRecheckDue with the
 * read-site clock (appClockNow in the web layer, real Date.now on writes).
 */
import type { BrokerRecord } from './schemas/record.js';

const DAY_MS = 86_400_000;

/** Deadline (unix ms) for the next recheck: `recheckDays` after `from`. */
export function computeRecheckDue(from: number, recheckDays: number): number {
  return from + recheckDays * DAY_MS;
}

/** Due once a deadline exists and `now` has reached or passed it. */
export function isRecheckDue(
  record: Pick<BrokerRecord, 'recheck_due'>,
  now: number,
): boolean {
  return record.recheck_due !== undefined && record.recheck_due <= now;
}
