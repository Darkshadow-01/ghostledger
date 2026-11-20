import { describe, it, expect } from 'vitest';
import { BrokerSpec } from '../schemas/broker-spec.js';
import { BrokerRecord } from '../schemas/record.js';
import { Profile } from '../schemas/profile.js';
import { generateLegalNotice } from '../legal-notice.js';

/**
 * Jurisdiction-aware legal notice generator: pure, zero network.
 * Only overdue `submitted`/`reappeared` records are eligible; everything
 * else returns null. Unknown jurisdiction throws loudly.
 */

const NOW = 1_800_000_000_000;
const DAY = 86_400_000;

const spec = BrokerSpec.parse({
  id: 'spokeo',
  name: 'Spokeo',
  url_base: 'https://www.spokeo.com',
  opt_out_type: 'web_form',
  found_if: { selector: '.listing-card', description: 'listing marker' },
  search_flow: [{ action: 'screenshot', selector: 'body', description: 'capture' }],
  opt_out_flow: [
    {
      action: 'pause_for_human',
      reason: 'final_submit',
      instruction: 'Review the removal form and submit it yourself.',
    },
  ],
});

const profile = Profile.parse({
  name_first: 'Ada',
  name_last: 'Example',
  email: 'ada@example.com',
  created_at: NOW - 10 * DAY,
  updated_at: NOW - 10 * DAY,
});

function record(overrides: Partial<Parameters<typeof BrokerRecord.parse>[0]> = {}): BrokerRecord {
  return BrokerRecord.parse({
    id: crypto.randomUUID(),
    broker_id: 'spokeo',
    state: 'submitted',
    found_at: NOW - 60 * DAY,
    submitted_at: NOW - 45 * DAY,
    recheck_due: NOW - DAY, // overdue
    created_at: NOW - 60 * DAY,
    updated_at: NOW - 45 * DAY,
    ...overrides,
  });
}

describe('Legal notice generator', () => {
  it('returns null for ineligible states (never overdue-gated)', () => {
    for (const state of ['found', 'confirmed_removed', 'not_found', 'awaiting_email'] as const) {
      expect(
        generateLegalNotice({ spec, record: record({ state, recheck_due: NOW - DAY }), profile, now: NOW }),
      ).toBeNull();
    }
  });

  it('returns null for a submitted record that is not yet overdue', () => {
    expect(
      generateLegalNotice({ spec, record: record({ recheck_due: NOW + DAY }), profile, now: NOW }),
    ).toBeNull();
  });

  it('returns null when recheck_due was never set', () => {
    expect(
      generateLegalNotice({ spec, record: record({ recheck_due: undefined }), profile, now: NOW }),
    ).toBeNull();
  });

  it('generates a CCPA/CPRA notice for an overdue submitted record', () => {
    const notice = generateLegalNotice({ spec, record: record(), profile, now: NOW });
    expect(notice).not.toBeNull();
    expect(notice).toContain('1798.105'); // right to delete
    expect(notice).toContain('1798.120'); // right to opt out of sale/sharing
    expect(notice).toContain('Spokeo');
    expect(notice).toContain('https://www.spokeo.com');
    expect(notice).toContain('ada@example.com');
  });

  it('treats `reappeared` as eligible', () => {
    const notice = generateLegalNotice({
      spec,
      record: record({ state: 'reappeared', confirmed_at: NOW - 30 * DAY }),
      profile,
      now: NOW,
    });
    expect(notice).toContain('1798.105');
  });

  it('generates a GDPR Art. 17 notice when jurisdiction is gdpr', () => {
    const notice = generateLegalNotice({ jurisdiction: 'gdpr', spec, record: record(), profile, now: NOW });
    expect(notice).toContain('Article 17');
    expect(notice).toContain('2016/679');
  });

  it('generates a Singapore PDPA notice when jurisdiction is pdpa', () => {
    const notice = generateLegalNotice({ jurisdiction: 'pdpa', spec, record: record(), profile, now: NOW });
    expect(notice).toContain('Personal Data Protection Act 2012');
    expect(notice).toContain('25'); // retention limitation (cease to retain)
  });

  it('throws loudly on an unknown jurisdiction (never silent default)', () => {
    expect(() =>
      generateLegalNotice({
        jurisdiction: 'pipeda' as 'ccpa',
        spec,
        record: record(),
        profile,
        now: NOW,
      }),
    ).toThrow(/jurisdiction/i);
  });
});
