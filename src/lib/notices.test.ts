import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import type { BrokerRecord, BrokerSpec, Jurisdiction, UserProfile } from '../types/ghostledger';
import { computeStatutoryDeadline, generateLegalNotice } from './notices';

const spec: BrokerSpec = {
  id: 'broker-alpha',
  name: 'Alpha People Search',
  category: 'people_search',
  spec_status: 'verified',
  region: 'us',
  url_base: 'https://alpha.test',
  search_url: 'https://alpha.test/search',
  opt_out_url: 'https://alpha.test/opt-out',
  flow_type: 'web_form',
  recheck_days: 30,
  requires_captcha: false,
  requires_email_verification: false,
  required_fields: ['first_name', 'last_name'],
  notes: 'test fixture',
};

const record: BrokerRecord = {
  broker_id: 'broker-alpha',
  state: 'submitted',
  profile_url: 'https://alpha.test/profile/ada',
  submitted_at: 1_700_000_000_000,
  confirmed_at: null,
  recheck_due: null,
  last_checked_at: null,
  updated_at: 1_700_000_000_000,
  evidence: [],
};

const profile: UserProfile = {
  first_name: 'Ada',
  last_name: 'Lovelace',
  email: 'ada@example.test',
  phone: '',
  city: 'London',
  state: 'LDN',
  street_address: '',
  zip_code: '',
  birth_year: '',
  broker_profile_urls: {},
  updated_at: 1_700_000_000_000,
};

const NOW = Date.UTC(2026, 10, 27); // 2026-11-27T00:00:00Z

function notice(jurisdiction: Jurisdiction, p: UserProfile | null = profile) {
  return generateLegalNotice({ jurisdiction, spec, record, profile: p, now: NOW });
}

describe('statutory notice bodies', () => {
  it('renders the CCPA notice with its citation, 45-day deadline, and deadline sentence', () => {
    const out = notice('ccpa');
    assert.equal(out.jurisdiction, 'ccpa');
    assert.equal(out.citation, 'California Civil Code §§ 1798.105 and 1798.120');
    assert.equal(out.statutory_deadline_days, 45);
    assert.match(out.body, /within 45 calendar days/);
    assert.match(out.body, /1798\.105/);
    assert.equal(out.body.includes('Ada Lovelace'), true);
  });

  it('renders the GDPR notice with Article 17 and its 30-day deadline sentence', () => {
    const out = notice('gdpr');
    assert.equal(out.jurisdiction, 'gdpr');
    assert.equal(out.citation, 'Article 17 of Regulation (EU) 2016/679 (GDPR)');
    assert.equal(out.statutory_deadline_days, 30);
    assert.match(out.body, /within one month \(30 days\) of receipt/);
    assert.match(out.body, /Article 17/);
  });

  it('renders the Singapore PDPA notice with its 30-day deadline sentence', () => {
    const out = notice('pdpa');
    assert.equal(out.jurisdiction, 'pdpa');
    assert.equal(
      out.citation,
      'Sections 16, 21 and 25 of the Personal Data Protection Act 2012 (Singapore)'
    );
    assert.equal(out.statutory_deadline_days, 30);
    assert.match(out.body, /confirm completion within 30 days/);
    assert.match(out.body, /Personal Data Protection Act 2012/);
  });

  it('renders a placeholder name instead of "undefined" when no profile exists', () => {
    for (const jurisdiction of ['ccpa', 'gdpr', 'pdpa'] as const) {
      const out = notice(jurisdiction, null);
      assert.equal(
        out.body.includes('undefined'),
        false,
        `${jurisdiction} body must never interpolate undefined`
      );
      assert.equal(out.subject.includes('undefined'), false);
      assert.match(out.body, /\[Data Subject Full Name\]/);
      assert.match(out.body, /\[Your Opt-Out Email\]/);
      assert.match(out.body, /\[City, State\]/);
    }
  });

  it('renders a placeholder name when the profile exists but has no name yet', () => {
    const blank: UserProfile = { ...profile, first_name: '', last_name: '' };
    const out = notice('ccpa', blank);
    assert.equal(out.body.includes('undefined'), false);
    assert.match(out.body, /\[Data Subject Full Name\]/);
  });
});

describe('computeStatutoryDeadline', () => {
  it('adds exactly 45 / 30 / 30 days for ccpa / gdpr / pdpa', () => {
    const day = 24 * 60 * 60 * 1000;
    assert.equal(computeStatutoryDeadline('ccpa', NOW), NOW + 45 * day);
    assert.equal(computeStatutoryDeadline('gdpr', NOW), NOW + 30 * day);
    assert.equal(computeStatutoryDeadline('pdpa', NOW), NOW + 30 * day);
  });

  it('agrees with the deadline the notice text declares', () => {
    for (const jurisdiction of ['ccpa', 'gdpr', 'pdpa'] as const) {
      const days = notice(jurisdiction).statutory_deadline_days;
      assert.equal(
        computeStatutoryDeadline(jurisdiction, NOW) - NOW,
        days * 24 * 60 * 60 * 1000,
        `${jurisdiction} deadline must match its own notice`
      );
    }
  });

  it('crosses Feb 29 in a leap year correctly', () => {
    const leap = Date.UTC(2024, 1, 29); // 2024-02-29
    assert.equal(
      new Date(computeStatutoryDeadline('ccpa', leap)).toISOString().slice(0, 10),
      '2024-04-14'
    );
    assert.equal(
      new Date(computeStatutoryDeadline('gdpr', leap)).toISOString().slice(0, 10),
      '2024-03-30'
    );
  });

  it('rolls Dec 31 into January of the next year', () => {
    const newYearsEve = Date.UTC(2025, 11, 31);
    assert.equal(
      new Date(computeStatutoryDeadline('gdpr', newYearsEve)).toISOString().slice(0, 10),
      '2026-01-30'
    );
    assert.equal(
      new Date(computeStatutoryDeadline('ccpa', newYearsEve)).toISOString().slice(0, 10),
      '2026-02-14'
    );
  });

  it('handles a 31st landing in a 30-day month and a non-leap February', () => {
    const march31 = Date.UTC(2025, 2, 31);
    assert.equal(
      new Date(computeStatutoryDeadline('gdpr', march31)).toISOString().slice(0, 10),
      '2025-04-30',
      'Mar 31 + 30 days is the last day of April'
    );
    const jan31 = Date.UTC(2025, 0, 31);
    assert.equal(
      new Date(computeStatutoryDeadline('gdpr', jan31)).toISOString().slice(0, 10),
      '2025-03-02',
      'Jan 31 + 30 days must clear a non-leap February'
    );
  });

  it('defaults to the current time when now is omitted', () => {
    const before = Date.now();
    const deadline = computeStatutoryDeadline('ccpa');
    const after = Date.now();
    const day = 24 * 60 * 60 * 1000;
    assert.ok(deadline >= before + 45 * day, 'deadline must be at least 45 days out');
    assert.ok(deadline <= after + 45 * day, 'deadline must be at most 45 days out');
  });
});
