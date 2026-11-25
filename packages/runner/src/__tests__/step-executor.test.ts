import { describe, it, expect } from 'vitest';
import fs from 'node:fs';
import path from 'node:path';
import os from 'node:os';
import crypto from 'node:crypto';
import type { Page } from 'playwright';
import type { Step } from '@ghostledger/core';
import type { PauseForHuman, RunnerProfile } from '../types.js';
import { interpolateTemplate, executeStep, AbortedByHumanError } from '../step-executor.js';

const profile: RunnerProfile = {
  name_first: 'Test',
  name_last: 'Person',
  city: 'Springfield',
  state: 'IL',
  email: 'test.person@example.com',
};

const screenshotsDir = path.join(
  os.tmpdir(),
  `ghostledger-runner-test-${crypto.randomBytes(6).toString('hex')}`,
);

interface FakeLocator {
  first: () => FakeLocator;
  waitFor: () => Promise<void>;
  fill: (value: string) => Promise<void>;
  click: () => Promise<void>;
  selectOption: () => Promise<void>;
}

function makeFakePage(): { page: Page; fillCalls: string[] } {
  const fillCalls: string[] = [];
  const locator: FakeLocator = {
    first: () => locator,
    waitFor: async () => undefined,
    fill: async (value: string) => {
      fillCalls.push(value);
    },
    click: async () => undefined,
    selectOption: async () => undefined,
  };
  const page = {
    // Playwright writes the file when given a path; the permission fix in
    // captureScreenshot depends on that, so the fake must honour it too.
    screenshot: async (opts?: { path?: string }) => {
      if (opts?.path) fs.writeFileSync(opts.path, 'fake-png');
    },
    locator: () => locator,
  } as unknown as Page;
  return { page, fillCalls };
}

const pauseStep: Step = {
  action: 'pause_for_human',
  reason: 'captcha',
  instruction: 'Solve the CAPTCHA in the browser, then click Continue.',
};

const continuePause: PauseForHuman = async () => ({ action: 'continue' });

describe('interpolateTemplate', () => {
  it('substitutes required profile fields', () => {
    const out = interpolateTemplate('{{name_first}} {{name_last}} <{{email}}>', profile);
    expect(out).toBe('Test Person <test.person@example.com>');
  });

  it('throws on an unknown key instead of leaking the raw placeholder', () => {
    expect(() => interpolateTemplate('{{ssn}}', profile)).toThrow(
      /Unknown profile template variable/,
    );
  });

  it('resolves optional keys to empty string when absent', () => {
    expect(interpolateTemplate('[{{profile_url}}][{{phone}}]', profile)).toBe('[][]');
  });
});

describe('executeStep', () => {
  it('interpolates profile values into fill steps', async () => {
    const { page, fillCalls } = makeFakePage();
    const fillStep: Step = {
      action: 'fill',
      selector: '[name="q"]',
      value: '{{name_first}} {{name_last}}',
      description: 'Fill search box',
      timeout_ms: 10_000,
    };

    const res = await executeStep(page, fillStep, 0, {
      brokerId: 'test-broker',
      profile,
      screenshotsDir,
      pauseForHuman: continuePause,
    });

    expect(res.success).toBe(true);
    expect(fillCalls).toEqual(['Test Person']);
  });

  it('awaits pause_for_human before completing the step (never fire-and-forget)', async () => {
    const { page } = makeFakePage();
    let humanResolved = false;
    const slowPause: PauseForHuman = async () => {
      await new Promise((resolve) => setTimeout(resolve, 20));
      humanResolved = true;
      return { action: 'continue' };
    };

    const res = await executeStep(page, pauseStep, 3, {
      brokerId: 'test-broker',
      profile,
      screenshotsDir,
      pauseForHuman: slowPause,
    });

    expect(humanResolved).toBe(true);
    expect(res.paused).toBe(true);
    expect(res.success).toBe(true);
  });

  it('throws AbortedByHumanError when the human aborts — flow must not advance', async () => {
    const { page } = makeFakePage();
    const abortPause: PauseForHuman = async () => ({
      action: 'abort',
      userNotes: 'human decided not to proceed',
    });

    await expect(
      executeStep(page, pauseStep, 1, {
        brokerId: 'test-broker',
        profile,
        screenshotsDir,
        pauseForHuman: abortPause,
      }),
    ).rejects.toThrow(AbortedByHumanError);
  });
});
