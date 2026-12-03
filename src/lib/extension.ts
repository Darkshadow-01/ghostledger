// SPA-side client for the GhostLedger MV3 extension bridge.
//
// Reachable only on externally-connectable origins (http://localhost/*) and
// only when the extension is installed — otherwise every function reports
// "absent" and the manual Stage 1 flow runs unchanged. Responses are
// validated with the SAME hand-rolled guard the extension ships, so the wire
// protocol has one definition and one validator on both ends. Memory-only by
// construction: nothing here is written to any storage.

import { validateBridgeResponse } from '@/extension/guards.js';

/** Pinned by the manifest `key`; the user never types an extension ID. */
export const EXTENSION_ID = 'cipchfieoicnnnigeibbdpppgjenlilo';

/**
 * The MV3 flow engine is proven against offline fixtures only
 * (docs/PIVOT-MEMO.md). It is a human-gated prefilled-search assistant, not a
 * live-automation promise, and it is on by default: absence of the extension
 * (no `ping`) degrades the UI to the manual prefilled link. Set
 * `VITE_EXPERIMENTAL_EXTENSION=0` to hide the bridge entirely.
 */
export const EXTENSION_BRIDGE_ENABLED =
  import.meta.env?.VITE_EXPERIMENTAL_EXTENSION !== '0';

export type AssistedProfileFields = Partial<
  Record<
    | 'first_name'
    | 'last_name'
    | 'email'
    | 'phone'
    | 'city'
    | 'state'
    | 'street_address'
    | 'zip_code'
    | 'birth_year',
    string
  >
>;

export type AssistedRunResult =
  | {
      ok: true;
      found: boolean;
      profileUrl: string;
      evidence: Array<{ label: string; dataUrl: string }>;
      pausedFor: string[];
      captureBlocked: boolean;
      /** Bounded card text for the local matcher; never persisted. */
      cards: Array<{ text: string; profileUrl: string }>;
    }
  | { ok: false; error: string };

interface ChromeRuntime {
  sendMessage(
    extensionId: string,
    message: unknown,
    callback: (response: unknown) => void
  ): unknown;
  lastError?: { message?: string };
}

function getRuntime(): ChromeRuntime | null {
  const chrome = (window as unknown as { chrome?: { runtime?: ChromeRuntime } }).chrome;
  const runtime = chrome?.runtime;
  return runtime && typeof runtime.sendMessage === 'function' ? runtime : null;
}

function send(message: unknown): Promise<unknown> {
  const runtime = getRuntime();
  if (!runtime) return Promise.resolve(null);
  return new Promise((resolve) => {
    try {
      runtime.sendMessage(EXTENSION_ID, message, (response) => {
        // lastError must be read inside the callback or Chrome reports a leak
        const err = runtime.lastError;
        resolve(err ? { __error: err.message ?? 'extension_error' } : response);
      });
    } catch (err) {
      resolve({ __error: err instanceof Error ? err.message : String(err) });
    }
  });
}

/**
 * The broker ids this extension build can assist with (computed from its own
 * spec table — never hardcoded here), or null when it is absent/unreachable.
 * Drives whether the assisted button renders at all.
 */
export async function getSupportedBrokers(): Promise<string[] | null> {
  if (!EXTENSION_BRIDGE_ENABLED) return null;
  if (!getRuntime()) return null;
  const pong = validateBridgeResponse(await send({ v: 1, type: 'ping' }));
  if (!pong || pong.type !== 'pong') return null;
  return pong.brokers;
}

/**
 * Runs one broker flow in a tab and returns its guard-validated result.
 * Never throws: every failure comes back as { ok: false, error } so the modal
 * can degrade to the manual flow instead of getting stuck.
 */
export async function runAssistedCheck(
  brokerId: string,
  mode: 'scan' | 'opt_out',
  profile: AssistedProfileFields | null,
  /** The broker's own required fields: nothing else in the profile travels. */
  requiredFields?: readonly string[]
): Promise<AssistedRunResult> {
  if (!getRuntime()) return { ok: false, error: 'extension_absent' };

  // A scan needs the four search fields even when the opt-out form asks for
  // different ones (Whitepages' removal form asks only for city/state). The
  // prefilled URL is built client-side from these; nothing else is added.
  const wanted = requiredFields ? new Set(requiredFields) : null;
  if (wanted && mode === 'scan') {
    for (const key of ['first_name', 'last_name', 'city', 'state'] as const) wanted.add(key);
  }
  const fields: Record<string, string> = {};
  for (const key of [
    'first_name',
    'last_name',
    'email',
    'phone',
    'city',
    'state',
    'street_address',
    'zip_code',
    'birth_year',
  ] as const) {
    if (wanted && !wanted.has(key)) continue;
    const value = profile?.[key]?.trim();
    if (value) fields[key] = value;
  }

  const resp = validateBridgeResponse(await send({ v: 1, type: 'run', brokerId, mode, fields }));
  if (!resp || resp.type !== 'result') return { ok: false, error: 'invalid_response' };
  if (!resp.ok) return { ok: false, error: resp.error };
  // The guard already proved these fields exist and have the right types.
  return {
    ok: true,
    found: resp.found,
    profileUrl: resp.profileUrl,
    evidence: resp.evidence,
    pausedFor: resp.pausedFor,
    captureBlocked: resp.captureBlocked,
    cards: resp.cards ?? [],
  };
}
