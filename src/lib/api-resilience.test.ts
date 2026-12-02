/**
 * Phase 4 — async resilience.
 *
 * Every request must be bounded and must fail with a message a person can act
 * on. A hung socket or a malformed body must not become an infinite spinner.
 */
import assert from 'node:assert/strict';
import { afterEach, describe, it } from 'node:test';
import { bootstrapServerSession } from './api-client';

const realFetch = globalThis.fetch;

afterEach(() => {
  globalThis.fetch = realFetch;
});

function rejectWith(name: string): void {
  globalThis.fetch = (() =>
    Promise.reject(Object.assign(new Error(name), { name }))) as typeof fetch;
}

describe('api-client: bounded failure paths', () => {
  it('maps a timeout to an actionable message, not the raw DOMException', async () => {
    rejectWith('TimeoutError');
    await assert.rejects(bootstrapServerSession(), (err: unknown) => {
      assert.ok(err instanceof Error);
      assert.match(err.message, /timed out/i);
      return true;
    });
  });

  it('maps an abort to the same actionable message', async () => {
    rejectWith('AbortError');
    await assert.rejects(bootstrapServerSession(), /timed out/i);
  });

  it('maps a malformed JSON body to an actionable message', async () => {
    globalThis.fetch = (() =>
      Promise.resolve(
        new Response('not json', { status: 200, headers: { 'content-type': 'application/json' } })
      )) as typeof fetch;
    await assert.rejects(bootstrapServerSession(), /invalid response/i);
  });

  it('keeps the status in the error for a non-JSON failure', async () => {
    globalThis.fetch = (() =>
      Promise.resolve(new Response('boom', { status: 502 }))) as typeof fetch;
    await assert.rejects(bootstrapServerSession(), /Request failed \(502\)/);
  });
});
