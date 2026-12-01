import assert from 'node:assert/strict';
import { after, before, describe, it } from 'node:test';
import { spawn, type ChildProcess } from 'node:child_process';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const projectRoot = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const port = 8300 + (process.pid % 400);
const base = `http://localhost:${port}`;
const dataDir = path.join('/tmp/opencode', `gl-authreset-${process.pid}`);
const dbPath = path.join(dataDir, 'test.db');
const outboxPath = path.join(dataDir, 'outbox.ndjson');

const ACCOUNT_ENV = JSON.stringify({ schema_version: 5 });
const VAULT_ENV = JSON.stringify({ schema_version: 5, profile: null });
const STORED_RECOVERY_VERIFIER = 'R'.repeat(43);

let child: ChildProcess;
let csrfToken = '';
let cookie = '';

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

/** An anonymous visitor does exactly this: fetch a pre-auth CSRF token, then act. */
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

/**
 * The reset link travels out-of-band: the HTTP body never carries a token, so the
 * test reads it from the dev/test outbox transport instead of the response.
 */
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

async function issueResetToken(email: string): Promise<string> {
  const res = await call('/api/auth/reset-request', { email });
  assert.equal(res.status, 200, `reset-request failed: ${await res.text()}`);
  return readResetTokenFromOutbox(email);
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

  await grabPreCsrf();
});

after(() => {
  child?.kill('SIGTERM');
  fs.rmSync(dataDir, { recursive: true, force: true });
});

describe('password reset link delivery', () => {
  it('delivers a usable single-use link through the outbox transport (end-to-end reset)', async () => {
    const email = `outbox-flow-${process.pid}@example.test`;
    await createAccount(email);
    const token = await issueResetToken(email);

    const res = await call('/api/auth/reset-confirm', {
      token,
      newPassword: 'outbox-delivered-pw-1',
      recoveryVerifier: STORED_RECOVERY_VERIFIER,
      accountEnvelope: ACCOUNT_ENV,
      vaultEnvelope: VAULT_ENV,
    });

    const body = (await res.json().catch(() => ({}))) as { authenticated?: boolean };
    assert.equal(res.status, 200, `outbox round-trip reset must work: ${JSON.stringify(body)}`);
    assert.equal(body.authenticated, true);
  });
});

describe('POST /api/auth/reset-confirm', () => {
  it('rejects a reset that does not know the recovery key, even with resetProfileNames: true', async () => {
    const email = `bypass-${process.pid}@example.test`;
    await createAccount(email);
    const token = await issueResetToken(email);

    const res = await call('/api/auth/reset-confirm', {
      token,
      newPassword: 'attacker-chosen-pw-1',
      recoveryVerifier: 'X'.repeat(43), // fresh verifier: cannot match the stored hash
      accountEnvelope: ACCOUNT_ENV,
      vaultEnvelope: VAULT_ENV,
      resetProfileNames: true,
    });

    const body = (await res.json().catch(() => ({}))) as { authenticated?: boolean; error?: string };
    assert.equal(res.status, 401, `expected rejection, got ${res.status}: ${JSON.stringify(body)}`);
    assert.equal(body.authenticated, undefined);
    assert.ok(body.error, 'should explain why the recovery key failed');
  });

  it('still completes a reset that presents the real recovery key', async () => {
    const email = `legit-${process.pid}@example.test`;
    await createAccount(email);
    const token = await issueResetToken(email);

    const res = await call('/api/auth/reset-confirm', {
      token,
      newPassword: 'brand-new-password-2',
      recoveryVerifier: STORED_RECOVERY_VERIFIER,
      accountEnvelope: ACCOUNT_ENV,
      vaultEnvelope: VAULT_ENV,
      resetProfileNames: false,
    });

    const body = (await res.json().catch(() => ({}))) as { authenticated?: boolean };
    assert.equal(res.status, 200, `legit reset must still work: ${JSON.stringify(body)}`);
    assert.equal(body.authenticated, true);
  });
});
