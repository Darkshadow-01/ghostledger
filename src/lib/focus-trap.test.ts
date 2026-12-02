import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import { nextFocusIndex } from './focus-trap';

describe('nextFocusIndex', () => {
  it('advances and wraps forward', () => {
    assert.equal(nextFocusIndex(0, 3, false), 1);
    assert.equal(nextFocusIndex(2, 3, false), 0);
  });

  it('steps back and wraps', () => {
    assert.equal(nextFocusIndex(0, 3, true), 2);
    assert.equal(nextFocusIndex(1, 3, true), 0);
  });

  it('enters at the first/last item when nothing is focused', () => {
    assert.equal(nextFocusIndex(-1, 3, false), 0);
    assert.equal(nextFocusIndex(-1, 3, true), 2);
  });

  it('reports no target for an empty dialog', () => {
    assert.equal(nextFocusIndex(-1, 0, false), -1);
  });
});
