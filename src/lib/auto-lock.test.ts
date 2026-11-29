import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import { AUTOLOCK_DEFAULT_MIN, normalizeAutoLockMinutes } from './auto-lock';

describe('normalizeAutoLockMinutes', () => {
  it('accepts every offered option verbatim', () => {
    for (const minutes of [5, 15, 30, 60]) {
      assert.equal(normalizeAutoLockMinutes(minutes), minutes);
      assert.equal(normalizeAutoLockMinutes(String(minutes)), minutes, 'stored values are strings');
    }
  });

  it('keeps an explicit Never (0)', () => {
    assert.equal(normalizeAutoLockMinutes(0), 0);
    assert.equal(normalizeAutoLockMinutes('0'), 0);
  });

  it('falls back to the default for garbage, negatives and unknown values', () => {
    for (const bad of [7, -5, 1000, NaN, null, undefined, '', 'soon', {}, []]) {
      assert.equal(
        normalizeAutoLockMinutes(bad),
        AUTOLOCK_DEFAULT_MIN,
        `${JSON.stringify(bad)} must fall back`
      );
    }
  });
});
