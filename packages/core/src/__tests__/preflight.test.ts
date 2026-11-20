import { describe, it, expect } from 'vitest';
import { BrokerSpec } from '../schemas/broker-spec.js';
import {
  PreFlightError,
  collectRequiredProfileFields,
  runPreFlight,
  type PreFlightProfileView,
} from '../preflight.js';

function makeSpec(overrides: Record<string, unknown>): unknown {
  return {
    id: 'test-broker',
    name: 'Test Broker',
    url_base: 'https://www.example-broker.com',
    opt_out_type: 'web_form',
    found_if: { selector: '.card', description: 'listing marker' },
    search_flow: [{ action: 'screenshot', selector: 'body', description: 'capture' }],
    opt_out_flow: [{ action: 'screenshot', selector: 'body', description: 'capture' }],
    ...overrides,
  };
}

const completeProfile: PreFlightProfileView = {
  name_first: 'Test',
  name_last: 'Person',
  city: 'Springfield',
  state: 'IL',
  email: 'test.person@example.com',
  profile_url: 'https://www.example-broker.com/profile/1',
};

function expectCode(fn: () => void, code: string, missing?: string[]): PreFlightError {
  let caught: unknown;
  try {
    fn();
  } catch (err) {
    caught = err;
  }
  expect(caught).toBeInstanceOf(PreFlightError);
  const err = caught as PreFlightError;
  expect(err.code).toBe(code);
  if (missing) expect(err.missingFields).toEqual(missing);
  return err;
}

describe('collectRequiredProfileFields', () => {
  it('derives required tokens from the executed flow only', () => {
    const spec = BrokerSpec.parse(
      makeSpec({
        search_flow: [
          {
            action: 'fill',
            selector: '[name="q"]',
            value: '{{name_first}} {{name_last}}',
            description: 'fill name',
          },
        ],
        opt_out_flow: [
          {
            action: 'fill',
            selector: '[name="url"]',
            value: '{{profile_url}}',
            description: 'fill listing url',
          },
          {
            action: 'fill',
            selector: '[name="email"]',
            value: '{{email}}',
            description: 'fill email',
          },
        ],
      }),
    );

    expect(collectRequiredProfileFields(spec, 'search')).toEqual([
      'name_first',
      'name_last',
    ]);
    expect(collectRequiredProfileFields(spec, 'opt_out')).toEqual([
      'profile_url',
      'email',
    ]);
  });

  it('deduplicates repeated tokens and preserves first-seen order', () => {
    const spec = BrokerSpec.parse(
      makeSpec({
        search_flow: [
          {
            action: 'fill',
            selector: '#a',
            value: '{{state}} {{city}} {{state}}',
            description: 'fill location',
          },
        ],
      }),
    );
    expect(collectRequiredProfileFields(spec, 'search')).toEqual(['state', 'city']);
  });

  it('does not treat optional-by-contract tokens (phone, dob_year) as required', () => {
    const spec = BrokerSpec.parse(
      makeSpec({
        search_flow: [
          {
            action: 'fill',
            selector: '#a',
            value: '{{phone}} {{dob_year}} {{name_first}}',
            description: 'fill',
          },
        ],
      }),
    );
    expect(collectRequiredProfileFields(spec, 'search')).toEqual(['name_first']);
  });
});

describe('runPreFlight', () => {
  const validSpec = BrokerSpec.parse(makeSpec({}));

  it('passes when vault is unlocked, profile complete, spec valid', () => {
    expect(() =>
      runPreFlight({
        vaultUnlocked: true,
        profile: completeProfile,
        spec: validSpec,
        flowKind: 'search',
      }),
    ).not.toThrow();
  });

  it('throws VAULT_LOCKED before any other check', () => {
    expectCode(
      () =>
        runPreFlight({
          vaultUnlocked: false,
          profile: null,
          spec: validSpec,
          flowKind: 'search',
        }),
      'VAULT_LOCKED',
    );
  });

  it('throws PROFILE_MISSING when no profile exists', () => {
    expectCode(
      () =>
        runPreFlight({
          vaultUnlocked: true,
          profile: null,
          spec: validSpec,
          flowKind: 'search',
        }),
      'PROFILE_MISSING',
    );
  });

  it('throws SPEC_INVALID when the spec fails schema validation', () => {
    expectCode(
      () =>
        runPreFlight({
          vaultUnlocked: true,
          profile: completeProfile,
          spec: { id: 'Bad ID!', name: '' },
          flowKind: 'search',
        }),
      'SPEC_INVALID',
    );
  });

  it('throws SPEC_INVALID when a flow references an unknown template variable', () => {
    const spec = BrokerSpec.parse(
      makeSpec({
        search_flow: [
          {
            action: 'fill',
            selector: '#a',
            value: '{{ssn}}',
            description: 'fill ssn',
          },
        ],
      }),
    );
    expectCode(
      () =>
        runPreFlight({
          vaultUnlocked: true,
          profile: completeProfile,
          spec,
          flowKind: 'search',
        }),
      'SPEC_INVALID',
    );
  });

  it('throws PROFILE_INCOMPLETE listing exactly the missing required fields', () => {
    const spec = BrokerSpec.parse(
      makeSpec({
        opt_out_flow: [
          {
            action: 'fill',
            selector: '#a',
            value: '{{profile_url}}',
            description: 'fill url',
          },
          {
            action: 'fill',
            selector: '#b',
            value: '{{city}}',
            description: 'fill city',
          },
        ],
      }),
    );
    expectCode(
      () =>
        runPreFlight({
          vaultUnlocked: true,
          profile: { ...completeProfile, profile_url: undefined, city: '   ' },
          spec,
          flowKind: 'opt_out',
        }),
      'PROFILE_INCOMPLETE',
      ['profile_url', 'city'],
    );
  });

  it('treats a blank email as missing (never lets an empty fill through)', () => {
    const spec = BrokerSpec.parse(
      makeSpec({
        opt_out_flow: [
          {
            action: 'fill',
            selector: '#e',
            value: '{{email}}',
            description: 'fill email',
          },
        ],
      }),
    );
    expectCode(
      () =>
        runPreFlight({
          vaultUnlocked: true,
          profile: { ...completeProfile, email: '' },
          spec,
          flowKind: 'opt_out',
        }),
      'PROFILE_INCOMPLETE',
      ['email'],
    );
  });

  it('error messages carry the code and field names, never profile values', () => {
    let message = '';
    try {
      runPreFlight({
        vaultUnlocked: true,
        profile: { ...completeProfile, email: '', city: undefined },
        spec: BrokerSpec.parse(
          makeSpec({
            search_flow: [
              {
                action: 'fill',
                selector: '#c',
                value: '{{email}} {{city}}',
                description: 'fill',
              },
            ],
          }),
        ),
        flowKind: 'search',
      });
    } catch (err) {
      message = (err as Error).message;
    }
    expect(message).toContain('PROFILE_INCOMPLETE');
    expect(message).toContain('email');
    expect(message).toContain('city');
    expect(message).not.toContain(completeProfile.name_first);
    expect(message).not.toContain(completeProfile.profile_url);
  });
});
