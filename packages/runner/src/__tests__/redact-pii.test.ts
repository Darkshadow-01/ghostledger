import { describe, it, expect } from 'vitest';
import { redactPii } from '../runner.js';
import type { RunnerProfile } from '../types.js';

/**
 * HARDENING-AUDIT.md P3-16: the error-path redaction built
 * `new RegExp(profile.name_first, 'gi')` from raw profile text. Two failures:
 * a name like `O(Jr)` parses as a group, so the literal name is never matched
 * (PII leaks into `error`), and `C++` throws SyntaxError from inside the
 * catch block, masking the original failure.
 */

const base: RunnerProfile = {
  name_first: 'Ada',
  name_last: 'Lovelace',
  city: 'London',
  state: 'LDN',
  email: 'ada@example.com',
};

describe('redactPii (P3-16)', () => {
  it('redacts a name containing regex metacharacters literally', () => {
    const profile: RunnerProfile = { ...base, name_first: 'O(Jr)', name_last: 'C++' };
    const msg = 'selector not found for O(Jr) C++ near listing';
    const out = redactPii(msg, profile);
    expect(out).not.toContain('O(Jr)');
    expect(out).not.toContain('C++');
    expect(out).toContain('[REDACTED_NAME]');
  });

  it('never throws on a profile value that is not a valid regex', () => {
    const profile: RunnerProfile = { ...base, name_first: '[unclosed', city: '5.00' };
    expect(() => redactPii('failed at [unclosed in 5.00', profile)).not.toThrow();
    const out = redactPii('failed at [unclosed in 5.00', profile);
    expect(out).not.toContain('[unclosed');
    // `5.00` must match literally, not as "5<any>00".
    expect(out).not.toContain('5.00');
  });

  it('redacts email and city case-insensitively as before', () => {
    const out = redactPii('bounce: ADA@EXAMPLE.COM in london', base);
    expect(out).not.toMatch(/ada@example\.com/i);
    expect(out).not.toMatch(/london/i);
    expect(out).toContain('[REDACTED_EMAIL]');
    expect(out).toContain('[REDACTED_LOCATION]');
  });
});
