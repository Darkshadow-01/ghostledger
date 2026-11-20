import { describe, it, expect } from 'vitest';
import { BrokerSpec } from '@ghostledger/core';
import {
  classify,
  detectChallenge,
  selectorsFor,
  probeUrl,
  type DriftProbe,
} from './drift-classify.js';

/**
 * Offline fixture tests for the drift classifier — the live canary itself
 * hits the network, but the classification logic is 100% offline-tested.
 * Priority: unreachable > challenge_gated > selector_drifted > healthy.
 */

function probe(overrides: Partial<DriftProbe> = {}): DriftProbe {
  return {
    brokerId: 'spokeo',
    phase: 'search',
    url: 'https://www.spokeo.com/',
    challengeMarkers: [],
    selectors: { '.listing-card': true },
    ...overrides,
  };
}

describe('Drift classifier', () => {
  it('classifies a clean probe as healthy', () => {
    expect(classify(probe())).toBe('healthy');
  });

  it('classifies a missing selector as selector_drifted', () => {
    expect(classify(probe({ selectors: { '.listing-card': false } }))).toBe('selector_drifted');
  });

  it('classifies challenge markers as challenge_gated (even when selectors also fail)', () => {
    expect(
      classify(
        probe({ challengeMarkers: ['cf-chl-'], selectors: { '.listing-card': false } }),
      ),
    ).toBe('challenge_gated');
  });

  it('classifies anti-bot HTTP statuses as challenge_gated', () => {
    for (const status of [403, 429, 503]) {
      expect(classify(probe({ httpStatus: status }))).toBe('challenge_gated');
    }
  });

  it('classifies navigation failures and dead pages as unreachable', () => {
    expect(classify(probe({ navError: 'net::ERR_CONNECTION_REFUSED' }))).toBe('unreachable');
    expect(classify(probe({ httpStatus: 404 }))).toBe('unreachable');
    expect(classify(probe({ httpStatus: 502 }))).toBe('unreachable');
    // Unreachable wins over every other signal.
    expect(
      classify(probe({ navError: 'timeout', httpStatus: 403, challengeMarkers: ['cf-chl-'] })),
    ).toBe('unreachable');
  });
});

describe('Challenge marker detection', () => {
  it('detects Cloudflare markers', () => {
    const html = '<html><head><title>Just a moment...</title></head><body><div id="cf-chl-widget"></div></body></html>';
    const markers = detectChallenge(html);
    expect(markers.length).toBeGreaterThan(0);
  });

  it('detects CAPTCHA widgets', () => {
    expect(detectChallenge('<div class="g-recaptcha" data-sitekey="x"></div>').length).toBeGreaterThan(0);
    expect(detectChallenge('<iframe src="https://challenges.cloudflare.com/turnstile"></iframe>').length).toBeGreaterThan(0);
  });

  it('returns no markers for an ordinary page', () => {
    expect(detectChallenge('<html><body><div class="listing-card">Result</div></body></html>')).toEqual([]);
  });
});

describe('selectorsFor — drift presence probes', () => {
  const spec = BrokerSpec.parse({
    id: 'spokeo',
    name: 'Spokeo',
    url_base: 'https://www.spokeo.com',
    opt_out_type: 'email',
    found_if: { selector: '.card[data-name]', description: 'result cards' },
    search_flow: [
      { action: 'screenshot', selector: 'body', description: 'capture' },
      { action: 'fill', selector: 'input[name="q"]', value: '{{name_first}}', description: 'name' },
      { action: 'click', selector: '.header-search-button', description: 'search' },
    ],
    opt_out_flow: [
      { action: 'screenshot', selector: 'body', description: 'capture' },
      { action: 'fill', selector: 'input[name="url"]', value: '{{profile_url}}', description: 'url' },
      {
        action: 'pause_for_human',
        reason: 'final_submit',
        instruction: 'Click submit yourself, then Continue.',
      },
    ],
  });

  it('probes the first fill/click selector of the phase flow, not found_if', () => {
    // found_if only matches a results page — a landing page has no cards.
    expect(selectorsFor(spec, 'search')).toEqual(['input[name="q"]']);
    expect(selectorsFor(spec, 'opt_out')).toEqual(['input[name="url"]']);
  });

  it('returns an empty list when the phase has no fill/click step', () => {
    const pauseOnly = BrokerSpec.parse({
      ...spec,
      opt_out_flow: [
        {
          action: 'pause_for_human',
          reason: 'final_submit',
          instruction: 'Click submit yourself, then Continue.',
        },
      ],
    });
    expect(selectorsFor(pauseOnly, 'opt_out')).toEqual([]);
  });
});

describe('probeUrl — drift probe target URLs', () => {
  const base = {
    id: 'probe-broker',
    name: 'Probe Broker',
    url_base: 'https://www.probe-broker.example',
    opt_out_type: 'web_form',
    search_flow: [{ action: 'wait', selector: 'h1', description: 'wait' }],
    opt_out_flow: [
      {
        action: 'pause_for_human',
        reason: 'final_submit',
        instruction: 'Click submit yourself, then Continue.',
      },
    ],
  };

  it('uses spec.opt_out_url for the opt_out phase when declared', () => {
    const spec = BrokerSpec.parse({
      ...base,
      opt_out_url: 'https://www.probe-broker.example/removal',
    });
    expect(probeUrl(spec, 'opt_out')).toBe('https://www.probe-broker.example/removal');
  });

  it('falls back to ${url_base}/optout when opt_out_url is omitted', () => {
    expect(probeUrl(BrokerSpec.parse(base), 'opt_out')).toBe(
      'https://www.probe-broker.example/optout',
    );
  });

  it('always probes url_base for the search phase', () => {
    const spec = BrokerSpec.parse({
      ...base,
      opt_out_url: 'https://www.probe-broker.example/removal',
    });
    expect(probeUrl(spec, 'search')).toBe('https://www.probe-broker.example');
  });
});
