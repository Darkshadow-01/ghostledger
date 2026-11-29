import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import { HIBP_USER_AGENT, lookupBreachesStateless } from './exposure.ts';
import {
  applyPermanentSuppression,
  checkEmailSuppression,
  computeEmailSuppressionHash,
  createDefaultExposureState,
  parseHibpFallbackInput,
} from '../src/lib/exposure.ts';
import { BROKER_SPECS } from '../src/lib/brokers.ts';

describe('HIBP exposure proxy & two-tier suppression', () => {
  it('returns configured: false and does not call upstream when HIBP_API_KEY is missing', async () => {
    let called = false;
    const mockFetch: typeof fetch = async () => {
      called = true;
      throw new Error('fetch should not be called without HIBP_API_KEY');
    };

    const result = await lookupBreachesStateless({
      email: 'alice@example.com',
      hibpApiKey: null,
      fetchImpl: mockFetch,
    });

    assert.equal(called, false);
    assert.equal(result.status, 200);
    assert.deepEqual(result.body, {
      configured: false,
      findings: [],
    });
  });

  it('maps upstream HIBP 404 to an empty findings array with required headers', async () => {
    let seenUrl = '';
    let seenApiKey = '';
    let seenUserAgent = '';

    const mockFetch: typeof fetch = async (input, init) => {
      seenUrl = String(input);
      const headers = new Headers(init?.headers);
      seenApiKey = headers.get('hibp-api-key') ?? '';
      seenUserAgent = headers.get('user-agent') ?? '';
      return new Response(null, { status: 404 });
    };

    const result = await lookupBreachesStateless({
      email: 'Clean.User@Example.com',
      hibpApiKey: 'test-hibp-secret',
      fetchImpl: mockFetch,
    });

    assert.equal(
      seenUrl,
      'https://haveibeenpwned.com/api/v3/breachedAccount/clean.user%40example.com?truncateResponse=false'
    );
    assert.equal(seenApiKey, 'test-hibp-secret');
    assert.equal(seenUserAgent, HIBP_USER_AGENT);
    assert.equal(result.status, 200);
    assert.deepEqual(result.body, {
      configured: true,
      findings: [],
    });
  });

  it('surfaces upstream HTTP 429 with Retry-After seconds', async () => {
    const mockFetch: typeof fetch = async () =>
      new Response('Rate limit exceeded', {
        status: 429,
        headers: { 'retry-after': '12' },
      });

    const result = await lookupBreachesStateless({
      email: 'user@example.com',
      hibpApiKey: 'test-hibp-secret',
      fetchImpl: mockFetch,
    });

    assert.equal(result.status, 429);
    if (result.status === 429) {
      assert.equal(result.retryAfter, '12');
      assert.equal(result.body.retryAfter, 12);
    }
  });

  it('Option 2 deletes breach findings while retaining sha256(email) suppression hash', async () => {
    const initial = {
      ...createDefaultExposureState(),
      findings: [
        {
          id: 'hibp:adobe:2013-10-04',
          name: 'Adobe',
          title: 'Adobe',
          domain: 'adobe.com',
          breach_date: '2013-10-04',
          pwn_count: 152445165,
          data_classes: ['Email addresses', 'Passwords'],
          description: 'Adobe breach',
          is_verified: true,
          source: 'hibp_api' as const,
        },
      ],
    };

    const fixedNow = 1_760_000_000_000;
    const suppressedState = await applyPermanentSuppression(
      initial,
      'Alice@Example.com ',
      fixedNow
    );

    assert.equal(suppressedState.visibility, 'suppressed');
    assert.deepEqual(suppressedState.findings, []);
    assert.ok(suppressedState.suppression);
    assert.equal(suppressedState.suppression.suppressed_since, fixedNow);

    const expectedHash = await computeEmailSuppressionHash('alice@example.com');
    assert.equal(suppressedState.suppression.email_sha256, expectedHash);
    assert.equal(suppressedState.suppression.email_sha256.length, 64);

    const checkHit = await checkEmailSuppression(suppressedState, 'ALICE@example.com');
    assert.deepEqual(checkHit, {
      suppressed: true,
      suppressed_since: fixedNow,
    });

    const checkMiss = await checkEmailSuppression(suppressedState, 'other@example.com');
    assert.deepEqual(checkMiss, { suppressed: false });
  });

  it('parses both HIBP JSON exports and plain-text breach lines in paste-back fallback', () => {
    const jsonFindings = parseHibpFallbackInput(
      JSON.stringify([
        {
          Name: 'Canva',
          Title: 'Canva',
          Domain: 'canva.com',
          BreachDate: '2019-05-24',
          PwnCount: 137272116,
          DataClasses: ['Email addresses', 'Passwords'],
        },
      ])
    );
    assert.equal(jsonFindings.length, 1);
    assert.equal(jsonFindings[0].title, 'Canva');
    assert.equal(jsonFindings[0].breach_date, '2019-05-24');
    assert.deepEqual(jsonFindings[0].data_classes, ['Email addresses', 'Passwords']);

    const textFindings = parseHibpFallbackInput(
      'Adobe · 2013-10-04 · Email addresses, Passwords\nLinkedIn (2012-05-05)'
    );
    assert.equal(textFindings.length, 2);
    assert.equal(textFindings[0].title, 'Adobe');
    assert.equal(textFindings[0].breach_date, '2013-10-04');
    assert.equal(textFindings[1].title, 'LinkedIn');
    assert.equal(textFindings[1].breach_date, '2012-05-05');
  });

  it('catalog contains ~100 brokers and platforms including search engines and social platforms', () => {
    assert.equal(BROKER_SPECS.length, 100);
    assert.ok(BROKER_SPECS.some((b) => b.category === 'search_engine'));
    assert.ok(BROKER_SPECS.some((b) => b.category === 'social_platform'));
  });
});
