import { describe, it, expect } from 'vitest';
import { computeRecheckDue, isRecheckDue } from '../recheck.js';

/**
 * Recheck schedule helpers — pure time math, 100% offline.
 * `recheck_due` is persisted on every scan commit; the due-for-recheck UI
 * (and the overdue statutory-notice gate) read it through isRecheckDue.
 */
const NOW = 1_800_000_000_000;
const DAY = 86_400_000;

describe('computeRecheckDue', () => {
  it('sets the deadline recheckDays after the commit time', () => {
    expect(computeRecheckDue(NOW, 30)).toBe(NOW + 30 * DAY);
  });
});

describe('isRecheckDue', () => {
  it('is due once now reaches the deadline', () => {
    expect(isRecheckDue({ recheck_due: NOW - 1 }, NOW)).toBe(true);
    expect(isRecheckDue({ recheck_due: NOW }, NOW)).toBe(true);
  });

  it('is not due before the deadline', () => {
    expect(isRecheckDue({ recheck_due: NOW + 1 }, NOW)).toBe(false);
  });

  it('is never due when no deadline was ever set', () => {
    expect(isRecheckDue({ recheck_due: undefined }, NOW)).toBe(false);
  });
});
