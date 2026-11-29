import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import type { Request, Response } from 'express';
import { getClientIp, isHttpsRequest, formatCookieClearFlags, httpsEnforcementMiddleware } from './security.ts';
import type { ServerEnvConfig } from './env.ts';

function makeReq(partial: Partial<Request>): Request {
  return partial as Request;
}

function makeRes() {
  const res = {
    statusCode: 200,
    location: null as string | null,
    redirected: false,
    status(code: number) {
      this.statusCode = code;
      return this;
    },
    redirect(code: number, location: string) {
      this.statusCode = code;
      this.location = location;
      this.redirected = true;
      return this;
    },
    json(_body: unknown) {
      return this;
    },
  };
  return res;
}

describe('getClientIp', () => {
  it('cannot be spoofed through the leftmost X-Forwarded-For entry', () => {
    // Rate limiters key on this value; the leftmost entry is fully attacker-controlled.
    const req = makeReq({
      headers: { 'x-forwarded-for': '203.0.113.9, 10.0.0.5' },
      ip: '10.0.0.5',
      socket: { remoteAddress: '10.0.0.5' },
    } as unknown as Partial<Request>);

    assert.equal(getClientIp(req), '10.0.0.5');
  });

  it('falls back to the socket address when nothing resolves an IP', () => {
    const req = makeReq({
      headers: {},
      socket: { remoteAddress: '192.168.1.7' },
    } as unknown as Partial<Request>);

    assert.equal(getClientIp(req), '192.168.1.7');
  });
});

describe('isHttpsRequest', () => {
  it('does not claim HTTPS just because the Host header is not localhost', () => {
    // Over plain HTTP on a LAN IP the session cookie is issued with `Secure`,
    // so the browser silently discards it and sign-in appears to succeed.
    const req = makeReq({
      headers: { host: '192.168.1.5:3000' },
      socket: { remoteAddress: '192.168.1.5' },
    } as unknown as Partial<Request>);

    assert.equal(isHttpsRequest(req), false);
  });

  it('still trusts a proxy that terminates TLS upstream', () => {
    const req = makeReq({
      headers: { host: 'ledger.example', 'x-forwarded-proto': 'https' },
    } as unknown as Partial<Request>);

    assert.equal(isHttpsRequest(req), true);
  });
});

describe('formatCookieClearFlags', () => {
  it('clears both attribute variants a cookie may have been set with', () => {
    // The jar is keyed by partition too: clearing with only the same-origin
    // variant leaves a Secure/Partitioned session cookie alive.
    const variants = formatCookieClearFlags('gl_session');

    assert.equal(variants.length, 2, `expected 2 Set-Cookie variants, got ${variants.length}`);
    assert.ok(
      variants.some((v) => v.includes('Secure') && v.includes('SameSite=None') && v.includes('Partitioned')),
      `missing partitioned/secure variant: ${variants.join(' | ')}`
    );
    assert.ok(
      variants.some((v) => v.includes('SameSite=Lax') && !v.includes('Partitioned')),
      `missing same-origin variant: ${variants.join(' | ')}`
    );
    for (const v of variants) {
      assert.ok(v.startsWith('gl_session=;'), `must clear the value: ${v}`);
      assert.ok(v.includes('Max-Age=0'), `must expire immediately: ${v}`);
      assert.ok(v.includes('HttpOnly'), `must stay HttpOnly: ${v}`);
    }
  });
});

describe('httpsEnforcementMiddleware', () => {
  const env = {
    enforceHttps: true,
    appUrl: null,
    allowedOrigins: ['https://ledger.example'],
    isProduction: true,
    nodeEnv: 'production',
    port: 3000,
  } as unknown as ServerEnvConfig;

  it('does not redirect to a host taken from attacker-controlled headers', () => {
    const res = makeRes();
    const req = makeReq({
      method: 'GET',
      originalUrl: '/reset?token=abc',
      headers: { host: 'evil.com', 'x-forwarded-host': 'evil.com' },
      socket: { remoteAddress: '203.0.113.9' },
    } as unknown as Partial<Request>);

    httpsEnforcementMiddleware(env)(req, res as unknown as Response, () => {});

    assert.notEqual(res.location, 'https://evil.com/reset?token=abc');
    assert.ok(res.location === null || !res.location.includes('evil.com'),
      `expected no attacker-controlled redirect, got: ${res.location}`);
  });
});
