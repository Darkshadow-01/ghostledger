/**
 * Option B Phase 1 — prefilled search URLs.
 *
 * These pin the only client-side construction of broker search terms. If a
 * template drifts, adds a field it should not carry, or can be pointed at a
 * foreign host, this suite fails before the UI can open a tab.
 */
import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import {
  ALLOWED_SEARCH_HOSTS,
  SEARCH_TEMPLATES,
  buildSearchUrl,
} from './search-url.js';

const PROFILE = {
  first_name: 'Jordan',
  last_name: 'Example',
  city: 'Seattle',
  state: 'WA',
  // Present in the vault, never allowed in a search URL.
  email: 'jordan@example.test',
  phone: '2065550100',
  street_address: '123 Main St',
  zip_code: '98101',
};

describe('buildSearchUrl: one deterministic URL per confirmed broker', () => {
  const expected: Record<string, string> = {
    spokeo: 'https://www.spokeo.com/search?q=Jordan+Example+Seattle+WA',
    whitepages: 'https://www.whitepages.com/name/Jordan-Example/Seattle-WA',
    intelius: 'https://www.intelius.com/people-search/Jordan-Example/WA',
    peoplelooker: 'https://www.peoplelooker.com/people-search/Jordan-Example/WA',
    ussearch:
      'https://www.ussearch.com/search?firstName=Jordan&lastName=Example&city=Seattle&state=WA',
    beenverified:
      'https://www.beenverified.com/rf/search/person?fname=Jordan&ln=Example&city=Seattle&state=WA',
    peoplefinders:
      'https://www.peoplefinders.com/search/people?firstName=Jordan&lastName=Example&city=Seattle&state=WA',
    fastpeoplesearch:
      'https://www.fastpeoplesearch.com/name/Jordan-Example_Seattle-WA',
    truepeoplesearch:
      'https://www.truepeoplesearch.com/results?name=Jordan%20Example&citystatezip=Seattle%20WA',
  };

  for (const [brokerId, url] of Object.entries(expected)) {
    it(`${brokerId} builds its confirmed shape`, () => {
      assert.equal(buildSearchUrl(brokerId, PROFILE), url);
    });
  }

  it('covers exactly the confirmed brokers (MyLife stays out)', () => {
    assert.deepEqual(Object.keys(SEARCH_TEMPLATES).sort(), Object.keys(expected).sort());
    assert.equal(buildSearchUrl('mylife', PROFILE), null);
  });
});

describe('buildSearchUrl: name and state fallbacks', () => {
  it('drops an empty city without leaving a separator', () => {
    assert.equal(
      buildSearchUrl('whitepages', { ...PROFILE, city: '' }),
      'https://www.whitepages.com/name/Jordan-Example/WA'
    );
    assert.equal(
      buildSearchUrl('ussearch', { ...PROFILE, city: '' }),
      'https://www.ussearch.com/search?firstName=Jordan&lastName=Example&state=WA'
    );
    assert.equal(
      buildSearchUrl('spokeo', { ...PROFILE, city: '' }),
      'https://www.spokeo.com/search?q=Jordan+Example+WA'
    );
  });

  it('falls back to a name-only path when city and state are blank', () => {
    assert.equal(
      buildSearchUrl('whitepages', { ...PROFILE, city: '', state: '' }),
      'https://www.whitepages.com/name/Jordan-Example'
    );
    assert.equal(
      buildSearchUrl('intelius', { ...PROFILE, state: '' }),
      'https://www.intelius.com/people-search/Jordan-Example'
    );
  });

  it('returns null when a required field is blank', () => {
    assert.equal(buildSearchUrl('spokeo', { ...PROFILE, first_name: '  ' }), null);
    assert.equal(buildSearchUrl('whitepages', { ...PROFILE, last_name: '' }), null);
  });
});

describe('buildSearchUrl: unknown brokers and hostile input', () => {
  it('returns null for an unknown broker id', () => {
    assert.equal(buildSearchUrl('not-a-broker', PROFILE), null);
    assert.equal(buildSearchUrl('', PROFILE), null);
  });

  it('keeps hostile values inside an allowlisted host, fully encoded', () => {
    const url = buildSearchUrl('spokeo', {
      ...PROFILE,
      first_name: 'https://evil.test/x?a=b',
      last_name: 'Example',
    });
    assert.ok(url);
    const parsed = new URL(url);
    assert.equal(parsed.hostname, 'www.spokeo.com');
    assert.ok(!parsed.search.includes('evil.test/x?a=b'));
  });

  it('every template is https and every produced host is allowlisted', () => {
    for (const [brokerId, entry] of Object.entries(SEARCH_TEMPLATES)) {
      assert.match(entry.template, /^https:\/\//, `${brokerId} must be https`);
    }
    for (const brokerId of Object.keys(SEARCH_TEMPLATES)) {
      const url = buildSearchUrl(brokerId, PROFILE);
      assert.ok(url, `${brokerId} must build`);
      assert.ok(
        ALLOWED_SEARCH_HOSTS.includes(new URL(url).hostname),
        `${brokerId} produced a foreign host`
      );
    }
  });
});

describe('buildSearchUrl: field minimization', () => {
  const ALLOWED_FIELDS = new Set(['first_name', 'last_name', 'city', 'state']);

  it('no template references contact, street or ZIP fields', () => {
    for (const [brokerId, entry] of Object.entries(SEARCH_TEMPLATES)) {
      for (const match of entry.template.matchAll(/\{([a-z_]+)\}/g)) {
        assert.ok(
          ALLOWED_FIELDS.has(match[1]),
          `${brokerId} template must not carry ${match[1]}`
        );
      }
      // `citystatezip` is a broker param name, not one of our fields; only
      // placeholders may introduce vault data, and the loop above pins those.
      assert.ok(
        !/\{(?:email|phone|street_address|zip_code)\}/.test(entry.template),
        `${brokerId} template must not interpolate a sensitive field`
      );
      for (const field of entry.required) {
        assert.ok(ALLOWED_FIELDS.has(field), `${brokerId} requires ${field}`);
      }
    }
  });

  it('extra vault fields never reach the URL', () => {
    for (const brokerId of Object.keys(SEARCH_TEMPLATES)) {
      const url = buildSearchUrl(brokerId, PROFILE);
      assert.ok(url);
      assert.ok(!url.includes('jordan%40example.test'), `${brokerId} leaked email`);
      assert.ok(!url.includes('2065550100'), `${brokerId} leaked phone`);
      assert.ok(!url.includes('123%20Main'), `${brokerId} leaked street`);
      assert.ok(!url.includes('98101'), `${brokerId} leaked ZIP`);
    }
  });
});
