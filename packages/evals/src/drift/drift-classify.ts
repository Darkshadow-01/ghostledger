/**
 * Drift classification — pure logic, 100% offline-tested.
 * The live `pnpm drift` canary gathers DriftProbes; this decides what they mean.
 * Priority: unreachable > challenge_gated > selector_drifted > healthy.
 */
import type { BrokerSpec, SelectorStep } from '@ghostledger/core';

export type DriftClassification = 'healthy' | 'selector_drifted' | 'challenge_gated' | 'unreachable';

export interface DriftProbe {
  brokerId: string;
  phase: 'search' | 'opt_out';
  url: string;
  /** Navigation threw (DNS failure, refused, timeout). */
  navError?: string;
  /** HTTP status of the main document, when known. */
  httpStatus?: number;
  /** Challenge markers found in the page HTML (see detectChallenge). */
  challengeMarkers: string[];
  /** Spec selectors that should exist on this landing page -> found? */
  selectors: Record<string, boolean>;
}

/** Anti-bot / CAPTCHA fingerprints seen on challenge interstitials. */
const CHALLENGE_MARKERS = [
  'cf-chl-',
  'challenge-platform',
  'checking your browser',
  'just a moment...',
  'turnstile',
  'g-recaptcha',
  'hcaptcha',
];

/** Returns the challenge markers present in an HTML fragment (case-insensitive). */
export function detectChallenge(html: string): string[] {
  const lower = html.toLowerCase();
  return CHALLENGE_MARKERS.filter((m) => lower.includes(m));
}

export function classify(probe: DriftProbe): DriftClassification {
  if (probe.navError !== undefined) return 'unreachable';
  if (probe.httpStatus !== undefined) {
    // Cloudflare / anti-bot interstitials answer 403/429/503 — a human can
    // pass them; anything else >= 400 means the page is simply gone.
    if (probe.httpStatus === 403 || probe.httpStatus === 429 || probe.httpStatus === 503) {
      return 'challenge_gated';
    }
    if (probe.httpStatus >= 400) return 'unreachable';
  }
  if (probe.challengeMarkers.length > 0) return 'challenge_gated';
  if (Object.values(probe.selectors).some((found) => !found)) return 'selector_drifted';
  return 'healthy';
}

/**
 * Presence probe for one phase: the flow's first fill/click selector (the
 * form the flow actually starts with). found_if can't be probed on a landing
 * page — home pages have no result cards to count.
 */
export function selectorsFor(
  spec: Pick<BrokerSpec, 'search_flow' | 'opt_out_flow'>,
  phase: 'search' | 'opt_out',
): string[] {
  const steps = phase === 'search' ? spec.search_flow : spec.opt_out_flow;
  const step = steps.find(
    (s): s is SelectorStep => s.action === 'fill' || s.action === 'click',
  );
  return step ? [step.selector] : [];
}

/**
 * Probe target for a phase: search always lands on url_base; opt_out uses
 * the inspected opt_out_url when declared, else the legacy /optout guess.
 */
export function probeUrl(
  spec: Pick<BrokerSpec, 'url_base' | 'opt_out_url'>,
  phase: 'search' | 'opt_out',
): string {
  if (phase === 'search') return spec.url_base;
  return spec.opt_out_url ?? `${spec.url_base}/optout`;
}
