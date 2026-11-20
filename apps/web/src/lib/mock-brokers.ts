import type { BrokerSpec } from '@ghostledger/core';

/**
 * Offline-safety adapter for e2e runs: when GHOSTLEDGER_MOCK_BROKERS is set
 * (JSON object of broker id -> local mock origin), returns the urlRewriteMap
 * that redirects the spec's initial URL to the local mock server, so automated
 * scans never touch live broker sites. Unset in normal use -> undefined.
 *
 * A malformed value throws so the misconfiguration surfaces as a visible
 * session error instead of silently falling back to the live site.
 */
export function getMockUrlRewriteMap(
  spec: BrokerSpec,
  flowKind: 'search' | 'opt_out',
): Record<string, string> | undefined {
  const raw = process.env.GHOSTLEDGER_MOCK_BROKERS;
  if (!raw) {
    return undefined;
  }
  const parsed: unknown = JSON.parse(raw);
  if (typeof parsed !== 'object' || parsed === null || Array.isArray(parsed)) {
    throw new Error('GHOSTLEDGER_MOCK_BROKERS must be a JSON object of broker id -> origin URL.');
  }
  const origin = (parsed as Record<string, unknown>)[spec.id];
  if (typeof origin !== 'string' || origin.length === 0) {
    return undefined;
  }
  const host = new URL(spec.url_base).host;
  return { [host]: `${origin.replace(/\/+$/, '')}/${spec.id}/${flowKind}` };
}
