import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import type { NextFunction, Request, Response } from 'express';
import { buildRequestLogLine, requestLogging, type RequestLogLine } from './request-log.ts';

const PII = 'ada.lovelace@example.test';

function run(
  req: Partial<Request>,
  status = 200
): { line: RequestLogLine; raw: string } {
  let line: RequestLogLine | undefined;
  const listeners: Record<string, () => void> = {};
  const res = {
    statusCode: status,
    on(event: string, cb: () => void) {
      listeners[event] = cb;
      return this;
    },
  } as unknown as Response;
  requestLogging((entry) => {
    line = entry;
  })(req as Request, res, (() => {}) as NextFunction);
  listeners.finish?.();
  assert.ok(line, 'the middleware must emit on finish');
  return { line, raw: JSON.stringify(line) };
}

describe('request logging is allowlisted', () => {
  it('emits exactly the safe fields', () => {
    const { line } = run({ method: 'POST', route: { path: '/api/auth/signin' } } as Partial<Request>);
    assert.deepEqual(Object.keys(line).sort(), [
      'duration_ms',
      'event',
      'method',
      'route',
      'status',
      'ts',
    ]);
    assert.equal(line.event, 'http_request');
    assert.equal(line.route, '/api/auth/signin');
  });

  it('never serializes query, headers, body or the raw path', () => {
    const { raw } = run({
      method: 'POST',
      path: `/api/auth/signin?email=${encodeURIComponent(PII)}`,
      route: { path: '/api/auth/signin' },
      query: { email: PII },
      headers: { cookie: `session=${PII}`, authorization: `Bearer ${PII}` },
      body: { email: PII, password: 'hunter2' },
    } as unknown as Partial<Request>);
    for (const secret of [PII, 'hunter2', 'session=', 'Bearer']) {
      assert.equal(raw.includes(secret), false, `log leaked ${secret}: ${raw}`);
    }
  });

  it('labels an unmatched path instead of echoing it', () => {
    const { line, raw } = run({
      method: 'GET',
      path: `/api/unknown/${encodeURIComponent(PII)}`,
      query: { q: PII },
    } as unknown as Partial<Request>);
    assert.equal(line.route, '(unmatched)');
    assert.equal(raw.includes(PII), false);
  });

  it('clamps and normalizes method and duration', () => {
    const line = buildRequestLogLine({
      method: 'get',
      route: '/api/health',
      status: 204,
      durationMs: -3.4,
      now: 0,
    });
    assert.equal(line.method, 'GET');
    assert.equal(line.duration_ms, 0);
    assert.equal(line.ts, '1970-01-01T00:00:00.000Z');
  });
});
