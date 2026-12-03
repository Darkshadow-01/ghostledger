import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import { NAV_ITEMS } from './routes';

describe('routes', () => {
  it('shares one navigation order across desktop and mobile', () => {
    assert.deepEqual(
      NAV_ITEMS.map((item) => item.id),
      ['exposure', 'dashboard', 'ledger', 'profile']
    );
    assert.deepEqual(
      NAV_ITEMS.map((item) => item.label),
      ['Exposure', 'Cases', 'Proof', 'Vault']
    );
  });
});
