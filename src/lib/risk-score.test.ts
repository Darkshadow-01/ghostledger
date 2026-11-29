import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import type { BrokerRecord, RecordState } from '../types/ghostledger';
import { computeRiskScore, riskBand, RISK_BANDS, RISK_FORMULA } from './risk-score';

const NOW = 1_700_000_000_000;

function record(overrides: Partial<BrokerRecord>): BrokerRecord {
  return {
    broker_id: 'b1',
    state: 'not_found',
    profile_url: '',
    submitted_at: null,
    confirmed_at: null,
    recheck_due: null,
    last_checked_at: null,
    updated_at: NOW,
    evidence: [],
    ...overrides,
  };
}

function records(...list: BrokerRecord[]): Record<string, BrokerRecord> {
  return Object.fromEntries(list.map((r) => [r.broker_id, r]));
}

describe('computeRiskScore', () => {
  it('empty vault -> 0 / Clear with every term zero', () => {
    const result = computeRiskScore({ records: {}, findings: [], now: NOW });
    assert.deepEqual(result, {
      score: 0,
      band: 'Clear',
      activeListings: 0,
      overdueRechecks: 0,
      breachFindings: 0,
    });
  });

  it('A alone: one active listing scores exactly 4', () => {
    const result = computeRiskScore({
      records: records(record({ broker_id: 'a', state: 'found' })),
      findings: [],
      now: NOW,
    });
    assert.equal(result.score, 4);
    assert.equal(result.activeListings, 1);
    assert.equal(result.band, 'Low');
  });

  it("A counts 'reappeared' but not 'submitted' or 'confirmed_removed'", () => {
    const result = computeRiskScore({
      records: records(
        record({ broker_id: 'a', state: 'reappeared' }),
        record({ broker_id: 'b', state: 'submitted' }),
        record({ broker_id: 'c', state: 'confirmed_removed' })
      ),
      findings: [],
      now: NOW,
    });
    assert.equal(result.activeListings, 1, 'only found/reappeared are active listings');
    assert.equal(result.score, 4);
  });

  it('O alone: overdue recheck scores exactly 2; a future due date does not', () => {
    const overdue = computeRiskScore({
      records: records(
        record({ broker_id: 'a', state: 'submitted', recheck_due: NOW - 1 }),
        record({ broker_id: 'b', state: 'submitted', recheck_due: NOW + 60_000 })
      ),
      findings: [],
      now: NOW,
    });
    assert.equal(overdue.overdueRechecks, 1);
    assert.equal(overdue.score, 2);

    const none = computeRiskScore({
      records: records(record({ broker_id: 'a', state: 'submitted', recheck_due: NOW + 1 })),
      findings: [],
      now: NOW,
    });
    assert.equal(none.overdueRechecks, 0);
    assert.equal(none.score, 0);
  });

  it('B alone: five findings score exactly 15, all of them counted', () => {
    const findings = [{ id: 1 }, { id: 2 }, { id: 3 }, { id: 4 }, { id: 5 }];
    const result = computeRiskScore({ records: {}, findings, now: NOW });
    assert.equal(result.breachFindings, 5);
    assert.equal(result.score, 15);
    assert.equal(result.band, 'Low');
  });

  it('terms combine exactly: 4A + 2O + 3B', () => {
    const result = computeRiskScore({
      records: records(
        record({ broker_id: 'a', state: 'found' }),
        record({ broker_id: 'b', state: 'found' }),
        record({ broker_id: 'c', state: 'found' }),
        record({ broker_id: 'd', state: 'found' }),
        record({ broker_id: 'e', state: 'submitted', recheck_due: NOW - 1 }),
        record({ broker_id: 'f', state: 'reappeared', recheck_due: NOW - 1 })
      ),
      findings: [{}, {}, {}],
      now: NOW,
    });
    // A=5 (found x4 + reappeared), O=2, B=3 -> 20 + 4 + 9 = 33
    assert.equal(result.score, 4 * 5 + 2 * 2 + 3 * 3);
    assert.equal(result.score, 33);
    assert.equal(result.band, 'Elevated');
  });

  it('caps at 100 no matter how large the raw sum is', () => {
    const many = Array.from({ length: 40 }, (_, i) => record({ broker_id: `r${i}`, state: 'found' }));
    const result = computeRiskScore({ records: records(...many), findings: [], now: NOW });
    assert.equal(result.score, 100, '4*40 = 160 must clamp to 100');
    assert.equal(result.band, 'Critical');
  });

  it('identical input -> identical output (deterministic)', () => {
    const input = {
      records: records(
        record({ broker_id: 'a', state: 'found' }),
        record({ broker_id: 'b', state: 'submitted', recheck_due: NOW - 5 })
      ),
      findings: [{ id: 'x' }],
      now: NOW,
    };
    assert.deepEqual(computeRiskScore(input), computeRiskScore(input));
  });
});

describe('riskBand — every edge', () => {
  const edges: Array<[number, string]> = [
    [0, 'Clear'],
    [1, 'Low'],
    [24, 'Low'],
    [25, 'Elevated'],
    [49, 'Elevated'],
    [50, 'High'],
    [74, 'High'],
    [75, 'Critical'],
    [100, 'Critical'],
  ];

  for (const [score, label] of edges) {
    it(`${score} -> ${label}`, () => {
      assert.equal(riskBand(score), label);
    });
  }

  it('band table is contiguous and ordered', () => {
    assert.equal(RISK_BANDS.length, 5);
    assert.equal(RISK_BANDS.reduce((sum, band) => sum + (band.max - band.min + 1), 0), 101);
  });

  it('formula string is exported for the UI disclosure', () => {
    assert.match(RISK_FORMULA, /min\(100, 4×A \+ 2×O \+ 3×B\)/);
  });
});
