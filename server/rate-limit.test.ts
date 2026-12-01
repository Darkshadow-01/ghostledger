import assert from 'node:assert/strict';
import { after, before, describe, it } from 'node:test';
import { spawn, type ChildProcess } from 'node:child_process';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { parseTrustProxy } from './env.ts';

const projectRoot = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const dataDir = path.join('/tmp/opencode', `gl-ratelimit-${process.pid}`);

let child: ChildProcess;
let base = '';

describe('parseTrustProxy', () => {
  it('defaults to not trusting a proxy outside production', () => {
    assert.equal(parseTrustProxy('', false), false);
    assert.equal(parseTrustProxy('   ', false), false);
    assert.equal(parseTrustProxy('not-a-number', false), false);
  });

  it('defaults to exactly one proxy hop in production', () => {
    // Express's `true` would trust every hop (leftmost X-Forwarded-For), which is
    // attacker-controlled; the production default must be one hop, not "all".
    assert.equal(parseTrustProxy('', true), 1);
    assert.equal(parseTrustProxy('not-a-number', true), 1);
  });

  it('parses explicit overrides', () => {
    assert.equal(parseTrustProxy('false', true), false);
    assert.equal(parseTrustProxy('0', true), false);
    assert.equal(parseTrustProxy('off', true), false);
    assert.equal(parseTrustProxy('true', false), true);
    assert.equal(parseTrustProxy('2', false), 2);
  });
});

before(async () => {
  const port = 8700 + (process.pid % 200);
  base = `http://localhost:${port}`;
  fs.mkdirSync(dataDir, { recursive: true });

  child = spawn(path.join(projectRoot, 'node_modules/.bin/tsx'), ['server.ts'], {
    cwd: projectRoot,
    env: {
      ...process.env,
      NODE_ENV: 'production',
      PORT: String(port),
      APP_URL: base,
      DB_PATH: path.join(dataDir, 'test.db'),
      TRUST_PROXY: 'false', // directly exposed server: X-Forwarded-For is attacker-controlled
      MFA_ENCRYPTION_KEY: 'ghostledger-test-mfa-key-0123456789-abcdefghijklmnop',
    },
    stdio: ['ignore', 'pipe', 'pipe'],
  });
  let log = '';
  child.stdout?.on('data', (chunk: Buffer) => (log += chunk.toString()));
  child.stderr?.on('data', (chunk: Buffer) => (log += chunk.toString()));

  const deadline = Date.now() + 60_000;
  for (;;) {
    try {
      const health = await fetch(`${base}/api/health`);
      if (health.ok) break;
    } catch {
      /* not up yet */
    }
    if (Date.now() > deadline) throw new Error(`server never became ready:\n${log}`);
    await new Promise((r) => setTimeout(r, 300));
  }
});

after(() => {
  child?.kill('SIGTERM');
  fs.rmSync(dataDir, { recursive: true, force: true });
});

describe('auth rate limiter with TRUST_PROXY=false', () => {
  it('cannot be bypassed by rotating the X-Forwarded-For header', async () => {
    const statuses: number[] = [];
    for (let i = 0; i < 13; i++) {
      const res = await fetch(`${base}/api/auth/signin`, {
        method: 'POST',
        headers: {
          'content-type': 'application/json',
          origin: base,
          'x-forwarded-for': `203.0.113.${i + 1}`, // each attempt claims a different client
        },
        body: JSON.stringify({ email: 'nobody@example.test', password: 'wrong-password-1' }),
      });
      statuses.push(res.status);
    }

    assert.equal(
      statuses[12],
      429,
      `13th attempt must be rate limited regardless of X-Forwarded-For; got: ${statuses.join(',')}`
    );
    assert.ok(
      statuses.slice(0, 12).every((s) => s !== 429),
      'first 12 attempts should still be inside the window'
    );
  });
});
