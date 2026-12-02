/**
 * Phase 3 P2 — the deterministic local matcher.
 *
 * The matcher decides whether a listing on a broker page is *this* person. It runs
 * entirely client-side against the unlocked vault and returns one of three verdicts.
 * The hard invariant under test: `ambiguous` can never be resolved by picking — only
 * a human can, so the aggregate never returns a `chosen` card for it.
 */
import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import type { UserProfile } from '../types/ghostledger';
import { matchCandidate, matchCandidates, resolveMatchAction, type CandidateCard } from './matcher';

// Fixed "now" so age arithmetic never depends on the wall clock.
const NOW = new Date('2026-06-01T00:00:00Z').getTime();

const PROFILE: UserProfile = {
  first_name: 'Ada',
  last_name: 'Lovelace',
  email: 'ada@example.test',
  phone: '+1 206 555 0142',
  city: 'Seattle',
  state: 'WA',
  street_address: '123 Analytical Engine Way',
  zip_code: '98101',
  birth_year: '1985',
  aliases: ['Augusta King'],
  alt_emails: ['ada.alt@example.test'],
  alt_phones: ['+1 206 555 0199'],
  broker_profile_urls: {},
  updated_at: NOW,
};

function card(text: string, profileUrl = 'https://www.spokeo.com/p/1'): CandidateCard {
  return { text, profileUrl };
}

describe('matchCandidate: the identity signals', () => {
  it('high: full name + city/state is enough', () => {
    const r = matchCandidate(PROFILE, card('Ada Lovelace, Seattle, WA'), NOW);
    assert.equal(r.verdict, 'high');
    assert.ok(r.score >= 6, `score ${r.score}`);
  });

  it('high: a maiden name in the aliases matches the listing', () => {
    const r = matchCandidate(PROFILE, card('Augusta King, 41, Seattle, WA'), NOW);
    assert.equal(r.verdict, 'high');
    assert.ok(r.reasons.some((x) => x.includes('alias')));
  });

  it('high: age within one year still matches', () => {
    for (const age of [40, 41, 42]) {
      const r = matchCandidate(PROFILE, card(`Ada Lovelace, ${age}, Seattle, WA`), NOW);
      assert.equal(r.verdict, 'high', `age ${age} must match`);
    }
  });

  it('never high: an age two or more years off', () => {
    for (const age of [38, 45]) {
      const r = matchCandidate(PROFILE, card(`Ada Lovelace, ${age}, Seattle, WA`), NOW);
      assert.notEqual(r.verdict, 'high', `age ${age} must not be high`);
    }
  });

  it('ambiguous: same name in a different city', () => {
    const r = matchCandidate(PROFILE, card('Ada Lovelace, Seattle, WA 98101'), NOW);
    const other = matchCandidate(PROFILE, card('Ada Lovelace, Portland, OR'), NOW);
    assert.equal(r.verdict, 'high');
    assert.equal(other.verdict, 'ambiguous');
  });

  it('mismatch: no name signal at all, however many other fields line up', () => {
    const r = matchCandidate(
      PROFILE,
      card('123 Analytical Engine Way, Seattle, WA 98101, 206-555-0142'),
      NOW
    );
    assert.equal(r.verdict, 'mismatch');
    assert.deepEqual(r.reasons, ['name:absent'], 'the name gate is what makes it a mismatch');
  });

  it('tolerates a missing age and phone on the listing', () => {
    const r = matchCandidate(PROFILE, card('Ada Lovelace — Seattle, WA'), NOW);
    assert.equal(r.verdict, 'high');
  });

  it('uses street, ZIP and phone suffix as extra confirmation', () => {
    const withAll = matchCandidate(
      PROFILE,
      card('Ada Lovelace, 41, 123 Analytical Engine Way, Seattle, WA 98101, 206-555-0142'),
      NOW
    );
    const nameOnly = matchCandidate(PROFILE, card('Ada Lovelace'), NOW);
    assert.ok(withAll.score > nameOnly.score);
    assert.equal(withAll.verdict, 'high');
  });

  it('does not read a house number or ZIP as an age', () => {
    // "42" is a house number here, not an age; the ZIP is five digits.
    const r = matchCandidate(PROFILE, card('Ada Lovelace, 42 Engine Way, Seattle, WA 98101'), NOW);
    assert.equal(
      r.reasons.some((x) => x.startsWith('age')),
      false,
      'no age signal should be extracted from a street number'
    );
  });
});

describe('matchCandidates: the aggregate is the safety gate', () => {
  it('chooses a card only when exactly one is high', () => {
    const out = matchCandidates(
      PROFILE,
      [
        card('Ada Lovelace, 41, Seattle, WA'),
        card('Grace Hopper, 45, Arlington, VA'),
        card('Ada Byron, 60, Miami, FL'),
      ],
      NOW
    );
    assert.equal(out.verdict, 'high');
    assert.equal(out.chosen?.text, 'Ada Lovelace, 41, Seattle, WA');
  });

  it('two high cards collapse to ambiguous — a common name is never auto-picked', () => {
    const out = matchCandidates(
      PROFILE,
      [
        card('Ada Lovelace, 41, Seattle, WA', 'https://www.spokeo.com/p/1'),
        card('Ada Lovelace, 41, Seattle, WA', 'https://www.spokeo.com/p/2'),
      ],
      NOW
    );
    assert.equal(out.verdict, 'ambiguous');
    assert.equal(out.chosen, null, 'ambiguity must never produce a chosen card');
  });

  it('a high card plus an ambiguous card is still ambiguous', () => {
    const out = matchCandidates(
      PROFILE,
      [card('Ada Lovelace, 41, Seattle, WA'), card('Ada Lovelace, Portland, OR')],
      NOW
    );
    assert.equal(out.verdict, 'ambiguous');
    assert.equal(out.chosen, null);
  });

  it('no high and at least one ambiguous is ambiguous, not mismatch', () => {
    const out = matchCandidates(PROFILE, [card('Ada Lovelace, Portland, OR')], NOW);
    assert.equal(out.verdict, 'ambiguous');
    assert.equal(out.chosen, null);
  });

  it('all mismatch is mismatch with nothing chosen', () => {
    const out = matchCandidates(PROFILE, [card('Grace Hopper, 45, Arlington, VA')], NOW);
    assert.equal(out.verdict, 'mismatch');
    assert.equal(out.chosen, null);
  });

  it('an empty page is mismatch, never a silent success', () => {
    const out = matchCandidates(PROFILE, [], NOW);
    assert.equal(out.verdict, 'mismatch');
    assert.equal(out.chosen, null);
  });

  it('is deterministic: the same input scores identically twice', () => {
    const cards = [card('Ada Lovelace, 41, Seattle, WA'), card('Ada Lovelace, Portland, OR')];
    assert.deepEqual(matchCandidates(PROFILE, cards, NOW), matchCandidates(PROFILE, cards, NOW));
  });
});

describe('resolveMatchAction: ambiguous is structurally unable to select', () => {
  it('selects only a high outcome, using that card URL', () => {
    const out = matchCandidates(
      PROFILE,
      [card('Ada Lovelace, 41, Seattle, WA', 'https://www.spokeo.com/p/7')],
      NOW
    );
    assert.deepEqual(resolveMatchAction(out), {
      action: 'select',
      profileUrl: 'https://www.spokeo.com/p/7',
    });
  });

  it('routes every ambiguous outcome to pause_for_human, never a URL', () => {
    const ambiguousCases = [
      // two highs
      [card('Ada Lovelace, 41, Seattle, WA', 'https://www.spokeo.com/p/1'), card('Ada Lovelace, 41, Seattle, WA', 'https://www.spokeo.com/p/2')],
      // high + ambiguous
      [card('Ada Lovelace, 41, Seattle, WA'), card('Ada Lovelace, Portland, OR')],
      // only ambiguous
      [card('Ada Lovelace, Portland, OR')],
    ];
    for (const cards of ambiguousCases) {
      const action = resolveMatchAction(matchCandidates(PROFILE, cards, NOW));
      assert.deepEqual(action, { action: 'pause_for_human' });
      assert.equal('profileUrl' in action, false, 'no URL may escape an ambiguous verdict');
    }
  });

  it('reports not_found for a pure mismatch', () => {
    const out = matchCandidates(PROFILE, [card('Grace Hopper, 45, Arlington, VA')], NOW);
    assert.deepEqual(resolveMatchAction(out), { action: 'not_found' });
  });
});

describe('matchCandidate: hostile and malformed input', () => {
  it('ignores a profile with no usable birth year instead of crashing', () => {
    const r = matchCandidate({ ...PROFILE, birth_year: 'n/a' }, card('Ada Lovelace, Seattle, WA'), NOW);
    assert.equal(r.verdict, 'high');
  });

  it('handles punctuation, casing and extra whitespace', () => {
    const r = matchCandidate(PROFILE, card('  ADA   LOVELACE ,  Seattle ,WA '), NOW);
    assert.equal(r.verdict, 'high');
  });

  it('does not treat a partial last-name match as a high signal', () => {
    const r = matchCandidate(PROFILE, card('Adam Lovelace, Seattle, WA'), NOW);
    assert.notEqual(r.verdict, 'high', 'a different first name must not be high');
  });
});
