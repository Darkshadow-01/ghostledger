import type { Page } from 'playwright';
import type { BrokerSpec } from '@ghostledger/core';
import { gotoCommitBounded } from '@ghostledger/runner';
import {
  classify,
  detectChallenge,
  selectorsFor,
  probeUrl,
  type DriftProbe,
  type DriftClassification,
} from './drift-classify.js';

export interface DriftResult {
  brokerId: string;
  phase: 'search' | 'opt_out';
  url: string;
  classification: DriftClassification;
  markers: string[];
}

/** Tighter-than-default goto bound: keeps a stalled broker inside the canary budget. */
export const DRIFT_GOTO_TIMEOUT_MS = 10_000;

export async function probe(
  page: Page,
  spec: BrokerSpec,
  phase: 'search' | 'opt_out',
): Promise<DriftResult> {
  const url = probeUrl(spec, phase);
  const wanted = selectorsFor(spec, phase);
  let navError: string | undefined;
  let httpStatus: number | undefined;
  let html = '';
  try {
    const response = await gotoCommitBounded(page, url, DRIFT_GOTO_TIMEOUT_MS);
    httpStatus = response?.status();
    html = await page.content();
  } catch (err: unknown) {
    navError = err instanceof Error ? err.message : String(err);
  }
  const selectors: Record<string, boolean> = {};
  for (const sel of wanted) {
    selectors[sel] = (await page.locator(sel).count()) > 0;
  }
  const probeResult: DriftProbe = {
    brokerId: spec.id,
    phase,
    url,
    ...(navError !== undefined ? { navError } : {}),
    ...(httpStatus !== undefined ? { httpStatus } : {}),
    challengeMarkers: html ? detectChallenge(html) : [],
    selectors,
  };
  return {
    brokerId: spec.id,
    phase,
    url,
    classification: classify(probeResult),
    markers: probeResult.challengeMarkers,
  };
}
