import type { Page } from 'playwright';
import type { Step, SelectorStep, PauseStep } from '@ghostledger/core';
import type { RunnerProfile, PauseForHuman, StepExecutionResult, PauseContext } from './types.js';
import { captureScreenshot } from './screenshot.js';

export class AbortedByHumanError extends Error {
  constructor(message = 'Execution was cancelled by the user during a human-in-the-loop pause.') {
    super(message);
    this.name = 'AbortedByHumanError';
  }
}

/** Hard cap on one pause_for_human wait — a human who never comes back (P1-2). */
export const DEFAULT_PAUSE_TIMEOUT_MS = 300_000;

/**
 * Bounds an otherwise unbounded await. The losing timer is always cleared, so
 * a wait that settled normally cannot keep the process alive afterwards.
 */
async function withDeadline<T>(promise: Promise<T>, ms: number, what: string): Promise<T> {
  let timer: NodeJS.Timeout | undefined;
  try {
    return await Promise.race([
      promise,
      new Promise<never>((_, reject) => {
        timer = setTimeout(() => reject(new Error(`${what} timed out after ${ms}ms`)), ms);
      }),
    ]);
  } finally {
    clearTimeout(timer);
  }
}

/**
 * Safely interpolates {{template_keys}} using user profile data.
 * Throws if a required placeholder cannot be resolved.
 */
export function interpolateTemplate(template: string, profile: RunnerProfile): string {
  return template.replace(/\{\{\s*([a-zA-Z0-9_]+)\s*\}\}/g, (match, key: string) => {
    switch (key) {
      case 'name_first':
        return profile.name_first;
      case 'name_last':
        return profile.name_last;
      case 'city':
        return profile.city;
      case 'state':
        return profile.state;
      case 'email':
        return profile.email;
      case 'phone':
        return profile.phone ?? '';
      case 'profile_url':
        return profile.profile_url ?? '';
      case 'dob_year':
        return profile.dob_year ? String(profile.dob_year) : '';
      default:
        throw new Error(`Unknown profile template variable: "${key}"`);
    }
  });
}

/**
 * Execute a single step in a flow.
 */
export async function executeStep(
  page: Page,
  step: Step,
  stepIndex: number,
  options: {
    brokerId: string;
    profile: RunnerProfile;
    screenshotsDir: string;
    pauseForHuman: PauseForHuman;
    pauseTimeoutMs?: number | undefined;
  },
): Promise<StepExecutionResult> {
  const startTime = Date.now();

  if (step.action === 'pause_for_human') {
    const pauseStep = step as PauseStep;
    // Capture evidence immediately before pausing
    const screenshotBefore = await captureScreenshot(page, {
      screenshotsDir: options.screenshotsDir,
      kind: 'pause',
    });

    const ctx: PauseContext = {
      brokerId: options.brokerId,
      stepIndex,
      reason: pauseStep.reason,
      instruction: pauseStep.instruction,
      screenshotBefore,
    };

    // P1-2: awaiting a human with no deadline is what left sessions paused and
    // Chromium alive forever — the flow must settle on its own.
    const result = await withDeadline(
      options.pauseForHuman(ctx),
      options.pauseTimeoutMs ?? DEFAULT_PAUSE_TIMEOUT_MS,
      'pause_for_human',
    );

    if (result.action === 'abort') {
      throw new AbortedByHumanError(result.userNotes ?? 'User aborted during verification gate');
    }

    return {
      stepIndex,
      action: 'pause_for_human',
      description: pauseStep.instruction,
      durationMs: Date.now() - startTime,
      screenshotPath: screenshotBefore,
      paused: true,
      success: true,
    };
  }

  const selectorStep = step as SelectorStep;
  const timeout = selectorStep.timeout_ms ?? 10_000;
  const locator = page.locator(selectorStep.selector).first();

  switch (selectorStep.action) {
    case 'fill': {
      if (!selectorStep.value) {
        throw new Error(`Step ${stepIndex} (${selectorStep.description}) has action 'fill' but no value provided`);
      }
      const filledValue = interpolateTemplate(selectorStep.value, options.profile);
      await locator.waitFor({ state: 'visible', timeout });
      await locator.fill(filledValue);
      break;
    }
    case 'click': {
      await locator.waitFor({ state: 'visible', timeout });
      await locator.click({ timeout });
      break;
    }
    case 'select': {
      if (!selectorStep.value) {
        throw new Error(`Step ${stepIndex} (${selectorStep.description}) has action 'select' but no value provided`);
      }
      const selectValue = interpolateTemplate(selectorStep.value, options.profile);
      await locator.waitFor({ state: 'visible', timeout });
      await locator.selectOption({ value: selectValue });
      break;
    }
    case 'wait': {
      await locator.waitFor({ state: 'visible', timeout });
      break;
    }
    case 'screenshot': {
      const screenshotPath = await captureScreenshot(page, {
        screenshotsDir: options.screenshotsDir,
        kind: 'before_scan',
      });
      return {
        stepIndex,
        action: 'screenshot',
        description: selectorStep.description,
        selector: selectorStep.selector,
        durationMs: Date.now() - startTime,
        screenshotPath,
        success: true,
      };
    }
  }

  return {
    stepIndex,
    action: selectorStep.action,
    description: selectorStep.description,
    selector: selectorStep.selector,
    durationMs: Date.now() - startTime,
    success: true,
  };
}
