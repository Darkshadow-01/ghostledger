import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import type { BrokerSpec } from '../types/ghostledger';
import { resolveBrokerName } from './brokers';

function spec(id: string, name: string): BrokerSpec {
  return {
    id,
    name,
    category: 'people_search',
    spec_status: 'custom',
    region: 'US',
    url_base: `https://${id}.example`,
    search_url: `https://${id}.example/search`,
    opt_out_url: `https://${id}.example/opt-out`,
    flow_type: 'web_form',
    recheck_days: 90,
    requires_captcha: false,
    requires_email_verification: false,
    required_fields: ['email'],
    notes: '',
  };
}

describe('resolveBrokerName', () => {
  const signed = [spec('custom-acme', 'Acme Removal')];

  it('resolves a custom broker to its name', () => {
    assert.equal(resolveBrokerName(signed, 'custom-acme'), 'Acme Removal');
  });

  it('resolves a catalog broker to its name', () => {
    assert.equal(resolveBrokerName(signed, 'spokeo'), 'Spokeo');
  });

  it('returns an unknown id unchanged', () => {
    assert.equal(resolveBrokerName(signed, 'ghost-broker'), 'ghost-broker');
  });

  it('labels a null id as the vault', () => {
    assert.equal(resolveBrokerName(signed, null), 'Vault');
  });
});
