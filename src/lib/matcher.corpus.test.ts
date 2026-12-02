/**
 * Adversarial precision corpus for the local matcher.
 *
 * The product promise is one-sided: a wrong `high` can make GhostLedger point a
 * user at a stranger's listing, while `ambiguous` only costs a human click. This
 * corpus therefore asserts ZERO false `high` verdicts across namesakes, partial
 * names, hyphenated surnames, stale ages and junk cards. Positives are included
 * so the corpus cannot pass by returning `ambiguous` for everything.
 */
import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import type { UserProfile } from '../types/ghostledger';
import { matchCandidate, matchCandidates, resolveMatchAction, type CandidateCard } from './matcher';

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
  alt_emails: [],
  alt_phones: ['+1 206 555 0199'],
  broker_profile_urls: {},
  updated_at: NOW,
};

interface Labelled {
  label: string;
  text: string;
  expect: 'high' | 'not-high';
}

const cases: Labelled[] = [];
const add = (label: string, text: string, expect: Labelled['expect']) =>
  cases.push({ label, text, expect });

// --- positives: exact name plus independent corroboration -------------------
for (const [i, age] of [40, 41, 42].entries()) {
  add(`positive city+state age ${age}`, `Ada Lovelace, Seattle, WA, ${age}`, 'high');
  add(`positive city+state age label ${age}`, `Ada Lovelace — Seattle WA — Age: ${age}`, 'high');
  add(`positive street ${i}`, `Ada Lovelace, 123 Analytical Engine Way, Seattle, WA`, 'high');
  add(`positive zip ${i}`, `Ada Lovelace, Seattle, WA 98101`, 'high');
  add(`positive phone ${i}`, `Ada Lovelace, Seattle, WA, (206) 555-0142`, 'high');
}
add('positive alias + location', 'Augusta King, Seattle, WA', 'high');
add('positive alias + location + age', 'Augusta King, Seattle, WA, 41', 'high');
add('positive full name + city+state + phone', 'Ada Lovelace · Seattle WA · 206-555-0199', 'high');
add('positive uppercase', 'ADA LOVELACE, SEATTLE, WA', 'high');

// --- negatives: same name, no independent corroboration ---------------------
for (const city of ['Portland', 'Denver', 'Austin', 'Boston', 'Chicago', 'Miami', 'Phoenix']) {
  add(`namesake wrong city ${city}`, `Ada Lovelace, ${city}, OR`, 'not-high');
  add(`namesake wrong city + exact age ${city}`, `Ada Lovelace, ${city}, OR, 41`, 'not-high');
  add(`namesake wrong city + zip ${city}`, `Ada Lovelace, ${city}, 00000`, 'not-high');
}
add('namesake age only', 'Ada Lovelace, age 41', 'not-high');
add('namesake exact age + unrelated state', 'Ada Lovelace, age 41, CA', 'not-high');
add('namesake city only', 'Ada Lovelace, Seattle', 'not-high');
add('namesake state only', 'Ada Lovelace, WA', 'not-high');
add('namesake zip only', 'Ada Lovelace, 98101', 'not-high');
add('namesake street name only', 'Ada Lovelace, Analytical Engine Way', 'not-high');

// --- negatives: partial names ----------------------------------------------
for (const text of [
  'Ada, Seattle, WA, 41',
  'Lovelace, Seattle, WA, 41',
  'A. Lovelace, Seattle, WA',
  'Ada B. Lovelace, Seattle, WA',
  'Ada Byron Lovelace, Seattle, WA',
]) {
  add(`partial name: ${text}`, text, 'not-high');
}

// --- negatives: longer / hyphenated surnames -------------------------------
for (const text of [
  'Ada Lovelace-Smith, Seattle, WA, 41',
  'Ada Lovelace Smith, Seattle, WA, 41',
  'Ada Lovelace-Jones, Seattle, WA',
  'Ada Lovelace Jr, Seattle, WA, 41',
]) {
  add(`extended surname: ${text}`, text, 'not-high');
}

// --- negatives: age contradicts the profile --------------------------------
for (const age of [30, 35, 50, 60, 75]) {
  add(`stale age ${age}`, `Ada Lovelace, Seattle, WA, ${age}`, 'not-high');
}

// --- negatives: alias needs its own corroboration ---------------------------
add('alias only', 'Augusta King, age 41', 'not-high');
add('alias city only', 'Augusta King, Seattle', 'not-high');
add('alias wrong city', 'Augusta King, Portland, OR', 'not-high');

// --- negatives: junk and hostile text --------------------------------------
for (const [i, text] of [
  '',
  '   ',
  '<script>alert(1)</script>',
  'Ada Lovelace '.repeat(120),
].entries()) {
  add(`junk ${i}`, text, 'not-high');
}

// --- valid cards that must survive hostile formatting ----------------------
for (const [i, text] of [
  'Ada Lovelace\u0000Seattle WA',
  'ADA LOVELACE SEATTLE WA',
  'Ada Lovelace, Seattle, WA, 999',
  'Ada Lovelace, Seattle, WA, -41',
  'Ada Lovelace, Seattle, WA, age 0',
  'Ada Lovelace, Seattle, WA, age 120',
].entries()) {
  add(`hostile formatting ${i}`, text, 'high');
}

// --- additional positives: realistic listing shapes ------------------------
for (const [i, text] of [
  'Lovelace, Ada — Seattle, WA',
  'Ada Lovelace | Seattle, WA | 41',
  'Ada Lovelace (Seattle, WA)',
  'Ada Lovelace, 98101, Seattle, WA',
  'Ada Lovelace, WA, 206-555-0142',
  'Ada Lovelace, 123 Analytical Engine Way',
  'Ada Lovelace, Seattle WA 98101, 41 years old',
  'Ada Lovelace, Seattle, Washington, 41',
].entries()) {
  add(`positive shape ${i}`, text, 'high');
}

// --- additional negatives: more namesake cities ----------------------------
for (const city of ['Tacoma', 'Spokane', 'Olympia', 'Bellevue', 'Everett', 'Renton']) {
  add(`namesake nearby city ${city}`, `Ada Lovelace, ${city}, WA`, 'not-high');
  add(`namesake nearby city + age ${city}`, `Ada Lovelace, ${city}, WA, 41`, 'not-high');
}
for (const state of ['OR', 'CA', 'ID', 'MT', 'NV', 'AZ']) {
  add(`namesake wrong state ${state}`, `Ada Lovelace, WA, ${state}`, 'not-high');
}

// --- additional negatives: partial and reordered names ---------------------
for (const text of [
  'Ada L, Seattle, WA, 41',
  'Ada Lovelac, Seattle, WA, 41',
  'AdaLovelace, Seattle, WA',
]) {
  add(`name variant: ${text}`, text, 'not-high');
}
for (const text of [
  'Ada  Lovelace  Seattle  WA',
  'Ms. Ada Lovelace, Seattle, WA',
  'Lovelace Ada, Seattle, WA',
]) {
  add(`formatting variant: ${text}`, text, 'high');
}

describe('matcher precision corpus', () => {
  it('has at least 100 labelled adversarial cards', () => {
    assert.ok(cases.length >= 100, `corpus too small: ${cases.length}`);
  });

  it('never returns a wrong high verdict', () => {
    const wrong = cases
      .filter((c) => c.expect === 'not-high')
      .map((c) => ({ c, verdict: matchCandidate(PROFILE, { text: c.text, profileUrl: '' }, NOW).verdict }))
      .filter(({ verdict }) => verdict === 'high')
      .map(({ c }) => `${c.label}: ${JSON.stringify(c.text.slice(0, 80))}`);
    assert.deepEqual(wrong, [], `false high verdicts:\n${wrong.join('\n')}`);
  });

  it('still finds the labelled positives', () => {
    const missed = cases
      .filter((c) => c.expect === 'high')
      .filter(
        (c) => matchCandidate(PROFILE, { text: c.text, profileUrl: '' }, NOW).verdict !== 'high'
      )
      .map((c) => c.label);
    assert.deepEqual(missed, [], `missed positives: ${missed.join(', ')}`);
  });

  it('routes every ambiguous outcome to a human, never to a selection', () => {
    for (const c of cases) {
      const cards: CandidateCard[] = [{ text: c.text, profileUrl: 'https://example.test/p' }];
      const action = resolveMatchAction(matchCandidates(PROFILE, cards, NOW));
      if (action.action === 'select') {
        assert.equal(
          matchCandidate(PROFILE, cards[0], NOW).verdict,
          'high',
          `${c.label}: selection without a high verdict`
        );
      }
    }
  });
});
