import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import type {
  BrokerRecord,
  BrokerSpec,
  ProfileFieldValues,
  UserProfile,
} from '../types/ghostledger';
import { buildSweepQueue, sweepPriority } from './sweep-queue';

const NOW = 1_700_000_000_000;

function spec(id: string, required: Array<keyof ProfileFieldValues> = ['email']): BrokerSpec {
  return {
    id,
    name: `Broker ${id}`,
    category: 'people_search',
    spec_status: 'verified',
    region: 'US',
    url_base: `https://${id}.example`,
    search_url: `https://${id}.example/search`,
    opt_out_url: `https://${id}.example/optout`,
    flow_type: 'web_form',
    recheck_days: 30,
    requires_captcha: false,
    requires_email_verification: false,
    required_fields: required,
    notes: '',
  };
}

function record(broker_id: string, overrides: Partial<BrokerRecord> = {}): BrokerRecord {
  return {
    broker_id,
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

function profile(overrides: Partial<ProfileFieldValues> = {}): UserProfile {
  return {
    first_name: 'Ada',
    last_name: 'Lovelace',
    email: 'ada@example.test',
    phone: '5550001111',
    city: 'London',
    state: 'CA',
    street_address: '1 Main St',
    zip_code: '90001',
    birth_year: '1990',
    broker_profile_urls: {},
    updated_at: NOW,
    ...overrides,
  };
}

describe('sweepPriority — D4 rule', () => {
  it('active exposure (found/reappeared) outranks overdue outranks rest', () => {
    assert.equal(sweepPriority(record('a', { state: 'found' }), NOW), 2);
    assert.equal(sweepPriority(record('b', { state: 'reappeared' }), NOW), 2);
    assert.equal(
      sweepPriority(record('c', { state: 'submitted', recheck_due: NOW - 1 }), NOW),
      1
    );
    assert.equal(sweepPriority(record('d', { state: 'not_found' }), NOW), 0);
    assert.equal(sweepPriority(record('e', { state: 'submitted', recheck_due: NOW + 1 }), NOW), 0);
    assert.equal(sweepPriority(undefined, NOW), 0, 'missing record = lowest priority');
  });
});

describe('buildSweepQueue', () => {
  it('filters out brokers blocked by preflight (missing profile fields)', () => {
    const ready = spec('ready', ['email']);
    const blocked = spec('blocked', ['state']);
    const queue = buildSweepQueue({
      specs: [ready, blocked],
      records: { ready: record('ready'), blocked: record('blocked') },
      profile: profile({ state: '' }), // satisfies ready (email only), blocks blocked
      mode: 'scan',
      now: NOW,
    });
    assert.deepEqual(
      queue.map((s) => s.id),
      ['ready'],
      'blocked brokers never enter the queue'
    );
  });

  it('orders by D4 priority: active exposure first, then overdue, then the rest', () => {
    const rest = spec('rest');
    const overdue = spec('overdue');
    const active = spec('active');
    const queue = buildSweepQueue({
      specs: [rest, overdue, active],
      records: {
        rest: record('rest', { state: 'not_found' }),
        overdue: record('overdue', { state: 'submitted', recheck_due: NOW - 1 }),
        active: record('active', { state: 'found' }),
      },
      profile: profile(),
      mode: 'scan',
      now: NOW,
    });
    assert.deepEqual(
      queue.map((s) => s.id),
      ['active', 'overdue', 'rest']
    );
  });

  it('is stable within ties (equal priority keeps input order)', () => {
    const specs = [spec('third'), spec('first'), spec('second'), spec('fourth')];
    const queue = buildSweepQueue({
      specs,
      records: Object.fromEntries(specs.map((s) => [s.id, record(s.id)])),
      profile: profile(),
      mode: 'scan',
      now: NOW,
    });
    assert.deepEqual(
      queue.map((s) => s.id),
      ['third', 'first', 'second', 'fourth'],
      'no priority differences -> original order preserved exactly'
    );
  });

  it('empty input -> empty queue', () => {
    assert.deepEqual(
      buildSweepQueue({ specs: [], records: {}, profile: profile(), mode: 'scan', now: NOW }),
      []
    );
  });

  it('a null profile blocks every broker that needs fields', () => {
    const queue = buildSweepQueue({
      specs: [spec('a'), spec('b')],
      records: { a: record('a'), b: record('b') },
      profile: null,
      mode: 'scan',
      now: NOW,
    });
    assert.deepEqual(queue, []);
  });
});
