import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import { formatDateLocal, formatDue, formatRelative } from './format-date';

const DAY = 86_400_000;
const NOW = Date.UTC(2026, 11, 3, 12, 0, 0);

describe('formatRelative', () => {
  it('labels today and yesterday', () => {
    assert.equal(formatRelative(NOW, NOW), 'Today');
    assert.equal(formatRelative(NOW, NOW - DAY), 'Yesterday');
  });

  it('counts days, months and years', () => {
    assert.equal(formatRelative(NOW, NOW - 3 * DAY), '3 days ago');
    assert.equal(formatRelative(NOW, NOW - 1 * DAY), 'Yesterday');
    assert.equal(formatRelative(NOW, NOW - 60 * DAY), '2 months ago');
    assert.equal(formatRelative(NOW, NOW - 400 * DAY), '1 year ago');
  });
});

describe('formatDue', () => {
  it('reads forward and backward', () => {
    assert.equal(formatDue(NOW, NOW), 'Due today');
    assert.equal(formatDue(NOW, NOW + DAY), 'Due in 1 day');
    assert.equal(formatDue(NOW, NOW + 12 * DAY), 'Due in 12 days');
    assert.equal(formatDue(NOW, NOW - 2 * DAY), 'Overdue by 2 days');
  });
});

describe('formatDateLocal', () => {
  it('renders a local calendar date without an ISO string', () => {
    const out = formatDateLocal(Date.UTC(2026, 11, 3, 12, 0, 0));
    assert.match(out, /2026/);
    assert.doesNotMatch(out, /T\d\d:/);
  });
});
