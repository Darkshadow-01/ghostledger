import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import { verifyLedgerChain } from './ledger';
import { buildDemoSession, DEMO_IDENTIFIERS, DEMO_PERSONA } from './demo';

describe('demo seed', () => {
  it('builds Sherry\u2019s vault without a server call', async () => {
    const session = await buildDemoSession();
    assert.equal(session.email, DEMO_PERSONA.email);
    assert.equal(session.vault.profile?.first_name, 'Sherry');
    assert.equal(session.vault.profile?.last_name, 'Verma');
    assert.ok(DEMO_IDENTIFIERS.length >= 4);
  });

  it('seeds every case state the dashboard summarises', async () => {
    const { vault } = await buildDemoSession();
    const states = Object.values(vault.records)
      .filter((record) => record.state !== 'not_scanned')
      .map((record) => record.state);
    for (const state of ['found', 'submitted', 'awaiting_email', 'confirmed_removed', 'reappeared']) {
      assert.ok(states.includes(state as (typeof states)[number]), `missing ${state}`);
    }
    assert.ok(Object.values(vault.records).some((record) => record.evidence.length > 0));
  });

  it('seeds a ledger chain that verifies', async () => {
    const { vault } = await buildDemoSession();
    const result = await verifyLedgerChain(vault.audit_log);
    assert.equal(result.valid, true);
    assert.ok(vault.audit_log.length >= 4);
  });
});
