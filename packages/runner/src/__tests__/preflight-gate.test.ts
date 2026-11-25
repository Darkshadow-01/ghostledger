import { describe, it, expect } from 'vitest';
import fs from 'node:fs';
import path from 'node:path';
import os from 'node:os';
import crypto from 'node:crypto';
import { BrokerSpec, PreFlightError } from '@ghostledger/core';
import { FlowRunner } from '../runner.js';
import type { PauseForHuman, RunnerProfile } from '../types.js';

/**
 * The runner must reject a run BEFORE launching a browser when pre-flight
 * fails: locked vault, incomplete profile, or invalid spec. A dead local
 * initialUrl guarantees the red run never touches the network.
 */

const DEAD_URL = 'https://127.0.0.1:9/';
const pauseForHuman: PauseForHuman = async () => ({ action: 'continue' });

const completeProfile: RunnerProfile = {
  name_first: 'Test',
  name_last: 'Person',
  city: 'Springfield',
  state: 'IL',
  email: 'test.person@example.com',
};

function makeSpec(overrides: Record<string, unknown>): BrokerSpec {
  return BrokerSpec.parse({
    id: 'gate-broker',
    name: 'Gate Broker',
    url_base: 'https://www.gate-broker.example',
    opt_out_type: 'web_form',
    found_if: { selector: '.card', description: 'listing marker' },
    search_flow: [
      { action: 'screenshot', selector: 'body', description: 'capture' },
    ],
    opt_out_flow: [
      {
        action: 'pause_for_human',
        reason: 'final_submit',
        instruction: 'Review the form, then click Continue to submit it.',
      },
    ],
    ...overrides,
  });
}

function freshScreenshotsDir(): string {
  return path.join(
    os.tmpdir(),
    `ghostledger-preflight-${crypto.randomBytes(6).toString('hex')}`,
  );
}

async function expectPreFlightRejection(
  run: () => Promise<unknown>,
  code: string,
  screenshotsDir: string,
): Promise<PreFlightError> {
  const startedAt = Date.now();
  let caught: unknown;
  try {
    await run();
  } catch (err) {
    caught = err;
  }
  const elapsedMs = Date.now() - startedAt;

  expect(caught).toBeInstanceOf(PreFlightError);
  // Rejected before any browser/navigation work happened.
  expect(elapsedMs).toBeLessThan(500);
  expect(fs.existsSync(screenshotsDir)).toBe(false);
  const err = caught as PreFlightError;
  expect(err.code).toBe(code);
  return err;
}

describe('FlowRunner pre-flight gate (before browser launch)', () => {
  it('rejects with VAULT_LOCKED when the vault attestation is locked', async () => {
    const screenshotsDir = freshScreenshotsDir();
    const runner = new FlowRunner({
      headless: true,
      screenshotsDir,
      pauseForHuman,
      vaultUnlocked: false,
    });

    await expectPreFlightRejection(
      () => runner.runFlow(makeSpec({}), 'search', completeProfile, DEAD_URL),
      'VAULT_LOCKED',
      screenshotsDir,
    );
  });

  it('rejects with PROFILE_INCOMPLETE listing the missing field names', async () => {
    const screenshotsDir = freshScreenshotsDir();
    const runner = new FlowRunner({
      headless: true,
      screenshotsDir,
      pauseForHuman,
      vaultUnlocked: true,
    });
    const spec = makeSpec({
      search_flow: [
        {
          action: 'fill',
          selector: '[name="email"]',
          value: '{{email}}',
          description: 'fill email',
        },
      ],
    });

    const err = await expectPreFlightRejection(
      () =>
        runner.runFlow(
          spec,
          'search',
          { ...completeProfile, email: '' },
          DEAD_URL,
        ),
      'PROFILE_INCOMPLETE',
      screenshotsDir,
    );
    expect(err.missingFields).toEqual(['email']);
    expect(err.message).not.toContain(completeProfile.name_first);
  });

  it('rejects with SPEC_INVALID when the spec fails schema validation', async () => {
    const screenshotsDir = freshScreenshotsDir();
    const runner = new FlowRunner({
      headless: true,
      screenshotsDir,
      pauseForHuman,
      vaultUnlocked: true,
    });
    const invalidSpec = { id: 'Bad ID!', name: '' } as unknown as BrokerSpec;

    await expectPreFlightRejection(
      () => runner.runFlow(invalidSpec, 'search', completeProfile, DEAD_URL),
      'SPEC_INVALID',
      screenshotsDir,
    );
  });

  it('defaults to library/fixture mode (vaultUnlocked omitted) so evals keep running', async () => {
    const screenshotsDir = freshScreenshotsDir();
    const runner = new FlowRunner({
      headless: true,
      screenshotsDir,
      pauseForHuman,
    });
    // Completes pre-flight (no rejection); the dead URL then fails the
    // navigation itself — proving the gate passed and launch was reached.
    const result = await runner.runFlow(makeSpec({}), 'search', completeProfile, DEAD_URL);
    expect(result.completed).toBe(false);
    expect(result.error).toContain('127.0.0.1');
  }, 30_000);
});
