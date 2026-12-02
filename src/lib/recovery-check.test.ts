/**
 * Phase 4 — sign-up recovery back-check.
 *
 * Showing a recovery key once is not proof the person stored it. Before the
 * vault opens, one random non-"GL" segment must be re-typed. Pure and
 * deterministic so the gate itself is testable.
 */
import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import { pickRecoverySegment, recoverySegmentMatches } from './recovery-check';

const KEY = 'GL-AAAA-BBBB-CCCC-DDDD-EEEE';

describe('pickRecoverySegment', () => {
  it('never picks the GL prefix', () => {
    for (const rand of [0, 0.2, 0.5, 0.8, 0.999]) {
      const pick = pickRecoverySegment(KEY, () => rand);
      assert.notEqual(pick.segment, 'GL');
      assert.ok(pick.index >= 1, 'index must point past the prefix');
    }
  });

  it('is deterministic for a given random source', () => {
    assert.deepEqual(pickRecoverySegment(KEY, () => 0), pickRecoverySegment(KEY, () => 0));
  });

  it('covers the first and last segment', () => {
    assert.equal(pickRecoverySegment(KEY, () => 0).segment, 'AAAA');
    assert.equal(pickRecoverySegment(KEY, () => 0.999).segment, 'EEEE');
  });

  it('degrades to an empty check for a malformed key', () => {
    const pick = pickRecoverySegment('GL', () => 0.5);
    assert.equal(pick.segment, '');
    assert.equal(pick.index, 0);
  });
});

describe('recoverySegmentMatches', () => {
  it('accepts the segment case-insensitively and with surrounding space', () => {
    assert.equal(recoverySegmentMatches('AAAA', ' aaaa '), true);
  });

  it('rejects a wrong or empty segment', () => {
    assert.equal(recoverySegmentMatches('AAAA', 'BBBB'), false);
    assert.equal(recoverySegmentMatches('AAAA', ''), false);
    assert.equal(recoverySegmentMatches('', ''), false);
  });
});
