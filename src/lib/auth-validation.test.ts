import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import {
  MAX_PASSWORD_LENGTH,
  MIN_PASSWORD_LENGTH,
  hasMinPasswordLength,
  isValidEmail,
} from './auth-validation';

describe('auth-validation policy', () => {
  it('keeps the shipped password bounds', () => {
    assert.equal(MIN_PASSWORD_LENGTH, 10);
    assert.equal(MAX_PASSWORD_LENGTH, 256);
  });

  it('accepts passwords at the minimum and rejects one below it', () => {
    assert.equal(hasMinPasswordLength('a'.repeat(MIN_PASSWORD_LENGTH)), true);
    assert.equal(hasMinPasswordLength('a'.repeat(MIN_PASSWORD_LENGTH - 1)), false);
    assert.equal(hasMinPasswordLength(''), false);
  });

  it('matches the previous inline email shape rule exactly', () => {
    // Old rule everywhere: value.trim().includes('@') — quirks included, on purpose.
    assert.equal(isValidEmail('user@example.test'), true);
    assert.equal(isValidEmail('  padded@x.test '), true);
    assert.equal(isValidEmail('no-at-sign'), false);
    assert.equal(isValidEmail('   '), false);
    assert.equal(isValidEmail('a@'), true); // intentionally permissive: unchanged behavior
  });
});
