import { chromium, type Browser, type BrowserContext, type Page } from 'playwright';
import { assertSafetyInvariants, requireFoundIf, runPreFlight, type BrokerSpec } from '@ghostledger/core';
import type { RunnerProfile, PauseForHuman, FlowExecutionResult, StepExecutionResult } from './types.js';
import { executeStep, AbortedByHumanError } from './step-executor.js';
import { assertNavigableUrl, gotoCommitBounded } from './navigation.js';

export interface RunnerOptions {
  headless?: boolean;
  screenshotsDir: string;
  pauseForHuman: PauseForHuman;
  /** In eval / fixture mode, map broker base URLs to local fixture URLs */
  urlRewriteMap?: Record<string, string>;
  /**
   * Attestation that the profile came from an unlocked vault. The web layer
   * always passes its real lock state; omitted means library/fixture mode
   * (synthetic profile, no vault exists) and is treated as unlocked.
   */
  vaultUnlocked?: boolean;
  /** Hard cap on a single pause_for_human wait. Default 5 minutes. */
  pauseTimeoutMs?: number;
  /** Hard cap on the whole flow. Default 10 minutes. */
  totalTimeoutMs?: number;
}

/** Nothing may hang forever: the flow gets a total budget on top of its
 *  per-step and per-pause bounds (HARDENING-AUDIT.md P1-2). */
export const DEFAULT_TOTAL_TIMEOUT_MS = 600_000;

/**
 * Redacts profile PII from an error message before it reaches logs/UI.
 * Profile text is escaped before becoming a pattern (P3-16): `O(Jr)` parsed
 * as a group and never matched the literal name, `C++` threw SyntaxError from
 * inside the catch block. Empty values are skipped — `new RegExp('')` would
 * otherwise splice the placeholder between every character.
 */
export function redactPii(message: string, profile: RunnerProfile): string {
  const escape = (s: string): string => s.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
  const rules: Array<[string, string]> = [
    // Email before names: `Ada` would otherwise eat the local-part of
    // `ADA@EXAMPLE.COM` and leave `[REDACTED_NAME]@example.com`.
    [profile.email, '[REDACTED_EMAIL]'],
    [profile.name_first, '[REDACTED_NAME]'],
    [profile.name_last, '[REDACTED_NAME]'],
    [profile.city, '[REDACTED_LOCATION]'],
  ];
  let out = message;
  for (const [value, placeholder] of rules) {
    if (value) out = out.replace(new RegExp(escape(value), 'gi'), placeholder);
  }
  return out;
}

/**
 * Starting URL for a flow: caller-supplied, else the spec's entry point,
 * then rewritten to the local mock origin when a rewrite map is active.
 */
function resolveTargetUrl(
  spec: BrokerSpec,
  flowKind: 'search' | 'opt_out',
  initialUrl: string | undefined,
  rewriteMap: Record<string, string> | undefined,
): string {
  let targetUrl =
    initialUrl ??
    (flowKind === 'search'
      ? spec.url_base
      : (spec.opt_out_url ?? `${spec.url_base}/optout`));
  if (rewriteMap) {
    for (const [pattern, replacement] of Object.entries(rewriteMap)) {
      if (targetUrl.includes(pattern)) {
        targetUrl = replacement;
        break;
      }
    }
  }
  return targetUrl;
}

export class FlowRunner {
  private readonly options: RunnerOptions;

  constructor(options: RunnerOptions) {
    this.options = options;
  }

  /**
   * Execute search or opt-out flow for a broker.
   */
  public async runFlow(
    spec: BrokerSpec,
    flowKind: 'search' | 'opt_out',
    profile: RunnerProfile,
    initialUrl?: string,
  ): Promise<FlowExecutionResult> {
    // 1. Pre-flight gate: vault attestation + profile completeness + spec
    //    validity (BrokerSpec.parse runs inside runPreFlight). Throws
    //    PreFlightError BEFORE any browser is launched.
    runPreFlight({
      vaultUnlocked: this.options.vaultUnlocked ?? true,
      profile,
      spec,
      flowKind,
    });
    assertSafetyInvariants(spec);

    // 2. Resolve + gate the starting URL BEFORE launching a browser: a
    //    refused scheme must not leave an orphan Chromium behind (P1-1).
    const targetUrl = resolveTargetUrl(spec, flowKind, initialUrl, this.options.urlRewriteMap);
    assertNavigableUrl(
      targetUrl,
      Boolean(this.options.urlRewriteMap) || Boolean(process.env.GHOSTLEDGER_MOCK_BROKERS),
    );

    const steps = flowKind === 'search' ? spec.search_flow : spec.opt_out_flow;
    const stepResults: StepExecutionResult[] = [];
    const evidencePaths: string[] = [];

    // 3. Launch browser with incognito context
    const browser: Browser = await chromium.launch({
      headless: this.options.headless ?? false,
    });

    const context: BrowserContext = await browser.newContext({
      viewport: { width: 1280, height: 900 },
      userAgent: 'Mozilla/5.0 (X11; Linux x86_64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Safari/537.36',
    });

    const page: Page = await context.newPage();

    const body = async (): Promise<FlowExecutionResult> => {
      try {
        // Commit-level wait + bounded readyState poll — challenge-gated entry
        // points replace their document, and a stalled page must fail bounded.
        await gotoCommitBounded(page, targetUrl);

        // Execute flow steps sequentially
        for (let i = 0; i < steps.length; i++) {
          const step = steps[i]!;
          const res = await executeStep(page, step, i, {
            brokerId: spec.id,
            profile,
            screenshotsDir: this.options.screenshotsDir,
            pauseForHuman: this.options.pauseForHuman,
            pauseTimeoutMs: this.options.pauseTimeoutMs,
          });

          stepResults.push(res);
          if (res.screenshotPath) {
            evidencePaths.push(res.screenshotPath);
          }
        }

        // Classify search results via the declarative found_if rule.
        let listingState: 'found' | 'not_found' | undefined;
        if (flowKind === 'search') {
          const foundIf = requireFoundIf(spec);
          const matches = await page.locator(foundIf.selector).count();
          listingState = matches > 0 ? 'found' : 'not_found';
        }

        return {
          brokerId: spec.id,
          flowKind,
          completed: true,
          aborted: false,
          listingState,
          steps: stepResults,
          evidencePaths,
        };
      } catch (err: unknown) {
        if (err instanceof AbortedByHumanError) {
          return {
            brokerId: spec.id,
            flowKind,
            completed: false,
            aborted: true,
            steps: stepResults,
            error: err.message,
            evidencePaths,
          };
        }

        // Redact PII from error message (escaped patterns — P3-16)
        const rawMsg = err instanceof Error ? err.message : String(err);
        const sanitizedMsg = redactPii(rawMsg, profile);

        return {
          brokerId: spec.id,
          flowKind,
          completed: false,
          aborted: false,
          steps: stepResults,
          error: sanitizedMsg,
          evidencePaths,
        };
      }
    };

    // P1-2 total deadline: every step and every pause is individually bounded,
    // but nothing may hang the flow forever. Losing this race still reaches the
    // finally below, so the browser is closed before the error propagates.
    const totalMs = this.options.totalTimeoutMs ?? DEFAULT_TOTAL_TIMEOUT_MS;
    let deadlineTimer: NodeJS.Timeout | undefined;
    const deadline = new Promise<never>((_, reject) => {
      deadlineTimer = setTimeout(
        () => reject(new Error(`scan timed out after ${totalMs}ms (total deadline)`)),
        totalMs,
      );
    });

    try {
      return await Promise.race([body(), deadline]);
    } finally {
      clearTimeout(deadlineTimer);
      await context.close();
      await browser.close();
    }
  }
}
