import { describe, it, expect, afterEach } from 'vitest';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { BrokerSpec } from '@ghostledger/core';
import { FlowRunner } from '../runner.js';
import type { PauseForHuman, RunnerProfile } from '../types.js';

/**
 * HARDENING-AUDIT.md P1-1, second half: the schema is https-only, but
 * runFlow() also accepts an initialUrl and rewrite targets that never pass
 * through BrokerSpec. The gate must refuse to hand those to Chromium — a
 * file:// target would otherwise be screenshotted straight into evidence.
 */

const spec = BrokerSpec.parse({
  id: 'scheme-gate',
  name: 'Scheme Gate',
  url_base: 'https://www.scheme-gate.example',
  opt_out_type: 'web_form',
  found_if: { selector: '.listing-card', description: 'listing marker' },
  search_flow: [{ action: 'wait', selector: 'body', description: 'wait for body' }],
  opt_out_flow: [
    { action: 'pause_for_human', reason: 'final_submit', instruction: 'Review the form, then submit.' },
  ],
});

const profile: RunnerProfile = {
  name_first: 'Test',
  name_last: 'Person',
  city: 'Springfield',
  state: 'IL',
  email: 'test.person@example.com',
};

const pauseForHuman: PauseForHuman = async () => ({ action: 'continue' });

let screenshotsDir: string;

function makeRunner(): FlowRunner {
  screenshotsDir = fs.mkdtempSync(path.join(os.tmpdir(), 'ghostledger-scheme-'));
  return new FlowRunner({ headless: true, screenshotsDir, pauseForHuman });
}

describe('navigation URL scheme gate (P1-1)', () => {
  afterEach(() => {
    delete process.env.GHOSTLEDGER_MOCK_BROKERS;
    if (screenshotsDir) fs.rmSync(screenshotsDir, { recursive: true, force: true });
  });

  it.each([
    'file:///etc/passwd',
    'javascript:alert(1)',
    'data:text/html,<script>alert(1)</script>',
    'http://169.254.169.254/latest/meta-data/',
    'ftp://files.example.com/x',
  ])('refuses to navigate to %s before launching a browser', async (url) => {
    await expect(makeRunner().runFlow(spec, 'search', profile, url)).rejects.toThrow(
      /must use https:\/\//,
    );
  });

  it('refuses loopback http when mock mode is off', async () => {
    await expect(
      makeRunner().runFlow(spec, 'search', profile, 'http://127.0.0.1:9/'),
    ).rejects.toThrow(/must use https:\/\//);
  });

  it('allows loopback http when GHOSTLEDGER_MOCK_BROKERS is set', async () => {
    process.env.GHOSTLEDGER_MOCK_BROKERS = '1';
    // Port 59999 is closed: reaching page.goto at all proves the gate let the
    // navigation through instead of rejecting the scheme.
    const result = await makeRunner().runFlow(spec, 'search', profile, 'http://127.0.0.1:59999/');
    expect(result.completed).toBe(false);
    expect(result.error ?? '').not.toMatch(/must use https:\/\//);
    expect(result.error ?? '').toMatch(/page\.goto/);
  });

  it('allows https targets with mock mode off', async () => {
    const result = await makeRunner().runFlow(
      spec,
      'search',
      profile,
      'https://127.0.0.1:59999/',
    );
    expect(result.completed).toBe(false);
    expect(result.error ?? '').not.toMatch(/must use https:\/\//);
    expect(result.error ?? '').toMatch(/page\.goto/);
  });
});
