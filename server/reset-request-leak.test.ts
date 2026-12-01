import assert from 'node:assert/strict';
import { after, before, describe, it } from 'node:test';
import { spawn, type ChildProcess } from 'node:child_process';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { DatabaseSync } from 'node:sqlite';

/**
 * P0-1: POST /api/auth/reset-request must be indistinguishable for known and
 * unknown addresses, and the raw single-use token must leave the process only
 * through the mail transport — never in HTTP JSON, logs, or security_events.
 *
 * Kept in its own file because the api_auth rate limiter (12 req / 15 min / IP)
 * would throttle a combined suite; a separate spawn gets a fresh bucket.
 */
const projectRoot = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const port = 8300 + (process.pid % 400);
const base = `http://localhost:${port}`;
const dataDir = path.join('/tmp/opencode', `gl-resetleak-${process.pid}`);
const dbPath = path.join(dataDir, 'test.db');
const outboxPath = path.join(dataDir, 'outbox.ndjson');

const ACCOUNT_ENV = JSON.stringify({ schema_version: 5 });
const VAULT_ENV = JSON.stringify({ schema_version: 5, profile: null });
const STORED_RECOVERY_VERIFIER = 'R'.repeat(43);

let child: ChildProcess;
let csrfToken = '';
let cookie = '';
let serverLog = '';

async function call(pathname: string, payload?: unknown): Promise<Response> {
  const headers: Record<string, string> = { origin: base };
  if (csrfToken) headers['x-csrf-token'] = csrfToken;
  if (cookie) headers.cookie = cookie;
  if (payload !== undefined) headers['content-type'] = 'application/json';
  return fetch(`${base}${pathname}`, {
    method: payload === undefined ? 'GET' : 'POST',
    headers,
    body: payload === undefined ? undefined : JSON.stringify(payload),
  });
}

async function grabPreCsrf(): Promise<void> {
  const res = await fetch(`${base}/api/auth/session`, { headers: { origin: base } });
  const seed = res.headers
    .getSetCookie()
    .find((c) => c.startsWith('gl_csrf_seed='))
    ?.split(';')[0];
  const body = (await res.json()) as { csrfToken: string };
  csrfToken = body.csrfToken;
  cookie = seed ?? '';
}

async function createAccount(email: string): Promise<void> {
  const res = await call('/api/auth/signup', {
    email,
    password: 'correct-horse-battery',
    recoveryVerifier: STORED_RECOVERY_VERIFIER,
    accountEnvelope: ACCOUNT_ENV,
    vaultEnvelope: VAULT_ENV,
  });
  assert.equal(res.status, 201, `signup failed: ${await res.text()}`);
}

async function requestResetLink(email: string): Promise<Record<string, unknown>> {
  const res = await call('/api/auth/reset-request', { email });
  const body = (await res.json()) as Record<string, unknown>;
  assert.equal(res.status, 200, `reset-request failed: ${JSON.stringify(body)}`);
  return body;
}

async function readResetTokenFromOutbox(email: string): Promise<string> {
  const deadline = Date.now() + 5_000;
  for (;;) {
    try {
      const raw = fs.readFileSync(outboxPath, 'utf8');
      for (const line of raw.split('\n')) {
        if (!line.trim()) continue;
        const msg = JSON.parse(line) as { to: string; text: string };
        if (msg.to !== email) continue;
        const match = msg.text.match(/reset_token=([^&\s"'<>]+)/);
        if (match) return decodeURIComponent(match[1]);
      }
    } catch {
      /* outbox not created yet */
    }
    if (Date.now() > deadline) throw new Error(`no outbox reset message for ${email}`);
    await new Promise((resolve) => setTimeout(resolve, 100));
  }
}

before(async () => {
  fs.mkdirSync(dataDir, { recursive: true });
  child = spawn(path.join(projectRoot, 'node_modules/.bin/tsx'), ['server.ts'], {
    cwd: projectRoot,
    env: {
      ...process.env,
      NODE_ENV: 'production',
      PORT: String(port),
      APP_URL: base,
      DB_PATH: dbPath,
      MAIL_OUTBOX_PATH: outboxPath,
      MFA_ENCRYPTION_KEY: 'ghostledger-test-mfa-key-0123456789-abcdefghijklmnop',
    },
    stdio: ['ignore', 'pipe', 'pipe'],
  });
  child.stdout?.on('data', (chunk: Buffer) => (serverLog += chunk.toString()));
  child.stderr?.on('data', (chunk: Buffer) => (serverLog += chunk.toString()));

  const deadline = Date.now() + 60_000;
  for (;;) {
    try {
      const health = await fetch(`${base}/api/health`);
      if (health.ok) break;
    } catch {
      /* not up yet */
    }
    if (Date.now() > deadline) throw new Error(`server never became ready:\n${serverLog}`);
    await new Promise((r) => setTimeout(r, 300));
  }

  await grabPreCsrf();
});

after(() => {
  child?.kill('SIGTERM');
  fs.rmSync(dataDir, { recursive: true, force: true });
});

describe('POST /api/auth/reset-request', () => {
  it('returns exactly { ok: true } for a registered email — no token, URL, or expiry in the body', async () => {
    const email = `leak-known-${process.pid}@example.test`;
    await createAccount(email);

    const body = await requestResetLink(email);

    assert.deepEqual(Object.keys(body).sort(), ['ok']);
    assert.equal(body.ok, true);
    assert.equal(body.resetToken, undefined);
    assert.equal(body.resetUrl, undefined);
    assert.equal(body.issued, undefined);
    assert.equal(body.expiresAt, undefined);
    assert.equal(body.ttlMinutes, undefined);
    assert.equal(body.message, undefined);
  });

  it('returns a byte-identical body for an unregistered email (no account enumeration)', async () => {
    const knownEmail = `leak-known2-${process.pid}@example.test`;
    await createAccount(knownEmail);

    const known = await requestResetLink(knownEmail);
    const unknown = await requestResetLink(`leak-unknown-${process.pid}@example.test`);

    assert.deepEqual(unknown, known, 'known and unknown addresses must be indistinguishable');
    assert.deepEqual(Object.keys(unknown).sort(), ['ok']);
  });

  it('never writes the raw token into the server log stream', async () => {
    const email = `leak-log-${process.pid}@example.test`;
    await createAccount(email);
    await requestResetLink(email);
    const token = await readResetTokenFromOutbox(email);

    assert.ok(token.length >= 32, 'outbox must carry a real token');
    assert.ok(!serverLog.includes(token), 'raw reset token leaked into stdout/stderr');
  });

  it('never writes the raw token into any security_events summary', async () => {
    const email = `leak-events-${process.pid}@example.test`;
    await createAccount(email);
    await requestResetLink(email);
    const token = await readResetTokenFromOutbox(email);

    const db = new DatabaseSync(dbPath, { readOnly: true });
    try {
      const rows = db.prepare('SELECT summary FROM security_events').all() as Array<{
        summary: string;
      }>;
      assert.ok(rows.length > 0, 'expected security events to be recorded');
      for (const row of rows) {
        assert.ok(
          !row.summary.includes(token),
          `token leaked into security_events: ${row.summary}`
        );
      }
    } finally {
      db.close();
    }
  });
});
