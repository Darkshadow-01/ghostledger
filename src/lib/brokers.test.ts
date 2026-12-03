/**
 * Stage 2.7 Wave B — catalog truthfulness invariants.
 *
 * A `pending_inspection` entry with `search_url === opt_out_url === url_base`
 * is a fake URL: the sweep would "opt out" of a bare homepage. These tests
 * force every catalog entry to be either honestly verified (distinct https
 * URLs, no placeholder notes) or honestly retired (dated reason), and keep the
 * MV3 extension slice pinned to verified entries only.
 */
import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import type { BrokerCategory, FlowType } from '../types/ghostledger';
import { BROKER_SPECS, countByCategory, familyOf, specStatusLabel } from './brokers';
import { SPEC_KEYS } from '../../extension/specs.js';

const CATEGORIES: readonly BrokerCategory[] = [
  'people_search',
  'reverse_phone',
  'public_records',
  'identity_social',
  'social_platform',
  'search_engine',
];
const FLOWS: readonly FlowType[] = ['web_form', 'email_verify', 'captcha_gate', 'profile_url'];
const STATUSES = ['verified', 'pending_inspection', 'retired'];

function isPlaceholderTriple(s: { search_url: string; opt_out_url: string; url_base: string }): boolean {
  return s.search_url === s.opt_out_url && s.opt_out_url === s.url_base;
}

describe('catalog truthfulness (Stage 2.7 Wave B)', () => {
  it('contains zero pending_inspection entries', () => {
    const pending = BROKER_SPECS.filter((s) => s.spec_status === 'pending_inspection').map((s) => s.id);
    assert.deepEqual(pending, [], `pending placeholders must be resolved: ${pending.join(', ')}`);
  });

  it('every verified entry has distinct https URLs and no placeholder notes', () => {
    const verified = BROKER_SPECS.filter((s) => s.spec_status === 'verified');
    assert.ok(verified.length >= 38, 'the pre-audit verified floor must not regress');
    for (const s of verified) {
      for (const u of [s.url_base, s.search_url, s.opt_out_url]) {
        const parsed = new URL(u);
        assert.equal(parsed.protocol, 'https:', `${s.id}: ${u} must be https`);
        assert.ok(parsed.hostname.length > 0, `${s.id}: hostname required`);
      }
      assert.ok(!isPlaceholderTriple(s), `${s.id}: bare-origin placeholder URLs`);
      assert.ok(!s.notes.includes('Pending live selector inspection'), `${s.id}: stale pending note`);
      assert.ok(!s.notes.startsWith('verify URL'), `${s.id}: stale unverified note`);
    }
  });

  it('every retired entry carries a dated reason and no placeholder URLs', () => {
    for (const s of BROKER_SPECS.filter((spec) => spec.spec_status === 'retired')) {
      assert.match(
        s.notes,
        /^Retired \d{4}-\d{2}-\d{2}: /,
        `${s.id}: retirement must state a dated reason, got: ${s.notes}`
      );
      for (const u of [s.url_base, s.search_url, s.opt_out_url]) {
        assert.equal(new URL(u).protocol, 'https:', `${s.id}: ${u} must stay https-shaped`);
      }
      assert.ok(!isPlaceholderTriple(s), `${s.id}: no placeholders on retired entries either`);
    }
  });

  it('the extension slice contains only verified catalog entries', () => {
    const byId = new Map(BROKER_SPECS.map((s) => [s.id, s]));
    for (const id of SPEC_KEYS as string[]) {
      const spec = byId.get(id);
      assert.ok(spec, `${id} must exist in the catalog`);
      assert.equal(
        spec.spec_status,
        'verified',
        `${id}: the extension may only drive verified brokers`
      );
    }
  });

  it('structural: unique ids, valid enums, sane recheck windows', () => {
    const ids = new Set<string>();
    for (const s of BROKER_SPECS) {
      assert.ok(!ids.has(s.id), `duplicate id ${s.id}`);
      ids.add(s.id);
      assert.ok(CATEGORIES.includes(s.category), `${s.id}: category`);
      assert.ok(FLOWS.includes(s.flow_type), `${s.id}: flow_type`);
      assert.ok(STATUSES.includes(s.spec_status), `${s.id}: spec_status`);
      assert.ok(
        Number.isInteger(s.recheck_days) && s.recheck_days >= 1 && s.recheck_days <= 365,
        `${s.id}: recheck_days`
      );
      assert.ok(s.required_fields.length > 0, `${s.id}: required_fields`);
    }
  });
});

describe('broker families: data brokers vs self-service guides', () => {
  it('classifies every category into exactly one family', () => {
    for (const category of CATEGORIES) {
      const family = familyOf(category);
      assert.ok(family === 'data_broker' || family === 'guide', `${category}: ${family}`);
    }
  });

  it('keeps people-search, reverse-phone and public-records as removal targets', () => {
    for (const category of ['people_search', 'reverse_phone', 'public_records'] as const) {
      assert.equal(familyOf(category), 'data_broker', `${category} is a third-party target`);
    }
  });

  it('keeps identity/social, social platforms and search engines as guides', () => {
    for (const category of ['identity_social', 'social_platform', 'search_engine'] as const) {
      assert.equal(familyOf(category), 'guide', `${category} is self-service`);
    }
  });
});

describe('catalogue freshness', () => {
  const STALE_AFTER_DAYS = 45;

  it('no verified row claims a verification older than the freshness window', () => {
    const cutoff = Date.now() - STALE_AFTER_DAYS * 24 * 60 * 60 * 1000;
    const verified = BROKER_SPECS.filter((spec) => spec.spec_status === 'verified');
    assert.ok(verified.length > 0, 'the verified set must not be empty');

    for (const spec of verified) {
      assert.ok(spec.last_verified, `${spec.id}: verified without a last_verified date`);
      const checked = Date.parse(`${spec.last_verified}T00:00:00Z`);
      assert.ok(Number.isFinite(checked), `${spec.id}: unparseable last_verified "${spec.last_verified}"`);
      assert.ok(
        checked >= cutoff,
        `${spec.id}: last_verified ${spec.last_verified} is older than ${STALE_AFTER_DAYS} days — re-run npm run catalog:verify`
      );
    }
  });
});

describe('specStatusLabel', () => {
  it('names every status in plain language', () => {
    assert.equal(specStatusLabel('verified'), 'Verified');
    assert.equal(specStatusLabel('custom'), 'Custom');
    assert.equal(specStatusLabel('retired'), 'Retired');
    assert.equal(specStatusLabel('pending_inspection'), 'Pending inspection');
  });
});

describe('countByCategory', () => {
  const base = {
    category: 'people_search' as const,
    region: 'US',
    url_base: 'https://example.com',
    search_url: 'https://example.com/search',
    opt_out_url: 'https://example.com/opt-out',
    flow_type: 'web_form' as const,
    recheck_days: 90,
    requires_captcha: false,
    requires_email_verification: false,
    required_fields: [] as [],
    notes: '',
  };
  const specs = [
    { ...base, id: 'a', name: 'A', spec_status: 'verified' as const },
    { ...base, id: 'b', name: 'B', spec_status: 'custom' as const, category: 'reverse_phone' as const },
    { ...base, id: 'c', name: 'C', spec_status: 'retired' as const },
    { ...base, id: 'd', name: 'D', spec_status: 'pending_inspection' as const },
  ];

  it('counts the same list the Cases table shows: verified plus custom', () => {
    const counts = countByCategory(specs);
    assert.equal(counts.people_search, 1);
    assert.equal(counts.reverse_phone, 1);
    assert.equal(
      Object.values(counts).reduce((sum, n) => sum + n, 0),
      2
    );
  });

  it('sums to the tracked count for the real catalog', () => {
    const counts = countByCategory(BROKER_SPECS);
    const tracked = BROKER_SPECS.filter(
      (s) => s.spec_status === 'verified' || s.spec_status === 'custom'
    ).length;
    assert.equal(
      Object.values(counts).reduce((sum, n) => sum + n, 0),
      tracked
    );
  });
});
