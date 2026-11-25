import { describe, it, expect, beforeEach, afterEach } from 'vitest';
import { NextRequest } from 'next/server';
import { GET } from './route';

/**
 * HARDENING-AUDIT.md P2-7: `?broker=` was joined onto the brokers directory
 * with no validation, so `whitepages/../whitepages` resolved to a real spec
 * and the handler carried on to render a dossier from request input.
 *
 * The guard lives in loadBrokerSpec (lib/broker-loader.test.ts); this pins the
 * route's behaviour: an id outside the grammar is a 404, never a resolve.
 *
 * The vault is stubbed so no Chromium launches — with the guard in place the
 * handler must bail before touching it.
 */
interface StubVault {
  isLocked: () => boolean;
  getBrokerRecord: () => unknown;
}

let calls: string[];

function stubVault(overrides: Partial<StubVault> = {}): void {
  const vault: StubVault = {
    isLocked: () => false,
    getBrokerRecord: () => {
      calls.push('getBrokerRecord');
      return { id: 'rec-1' };
    },
    ...overrides,
  };
  (globalThis as { __ghostledgerVault?: unknown }).__ghostledgerVault = vault;
}

function req(broker: string): NextRequest {
  return new NextRequest(`http://127.0.0.1:3000/api/dossier?broker=${encodeURIComponent(broker)}`);
}

describe('dossier route id validation (P2-7)', () => {
  const original = (globalThis as { __ghostledgerVault?: unknown }).__ghostledgerVault;

  beforeEach(() => {
    calls = [];
  });

  afterEach(() => {
    (globalThis as { __ghostledgerVault?: unknown }).__ghostledgerVault = original;
  });

  it('404s an id that escapes and comes back instead of resolving it', async () => {
    stubVault();
    const res = await GET(req('whitepages/../whitepages'));
    expect(res.status).toBe(404);
    // Never reached the vault — the refusal happened at the loader.
    expect(calls).toEqual([]);
  });

  it('404s a parent-directory walk', async () => {
    stubVault();
    const res = await GET(req('../../../../etc'));
    expect(res.status).toBe(404);
    expect(calls).toEqual([]);
  });

  it('404s an unknown broker without leaking whether it exists', async () => {
    stubVault();
    const res = await GET(req('no-such-broker'));
    expect(res.status).toBe(404);
    expect(calls).toEqual([]);
  });

  it('still resolves a legitimate id all the way to the vault lookup', async () => {
    // No record → the handler 404s before renderPdf, so this proves the id
    // passed the loader (vault was reached) without spawning Chromium.
    stubVault({
      getBrokerRecord: () => {
        calls.push('getBrokerRecord');
        return null;
      },
    });
    const res = await GET(req('whitepages'));
    expect(calls).toContain('getBrokerRecord');
    expect(res.status).toBe(404);
  });
});
