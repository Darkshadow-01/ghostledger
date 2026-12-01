import assert from 'node:assert/strict';
import { after, before, describe, it } from 'node:test';
import { spawn, type ChildProcess } from 'node:child_process';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

/**
 * P0-1: the reset-link envelope release boundary.
 *
 * `GET /api/auth/reset-validate` must be metadata-only (validity, masked
 * address, expiry) — the encrypted envelopes may only be released by
 * `POST /api/auth/reset-challenge`, which requires BOTH reset factors: the
 * emailed token and the offline recovery verifier.
 *
 * Own spawned server: these tests spend the api_auth bucket (12/15min/IP)
 * that server/auth-reset.test.ts already nearly fills — a shared process
 * would 429 before reaching the assertions.
 *
 * Port 9100+ avoids every other server test's range (8300-8999).
 */
const projectRoot = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const port = 9100 + (process.pid % 50);
const base = `http://localhost:${port}`;
const dataDir = path.join('/tmp/opencode', `gl-authreset-validate-${process.pid}`);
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

/** Same outbox transport contract as server/auth-reset.test.ts. */
async function issueResetToken(email: string): Promise<string> {
  const res = await call('/api/auth/reset-request', { email });
  assert.equal(res.status, 200, `reset-request failed: ${await res.text()}`);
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
    await new Promise((r) => setTimeout(r, 100));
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

describe('GET /api/auth/reset-validate', () => {
  it('returns metadata only: no envelopes, no raw email, masked display address', async () => {
    const email = `validate-${process.pid}@example.test`;
    await createAccount(email);
    const token = await issueResetToken(email);

    const res = await call(`/api/auth/reset-validate?token=${encodeURIComponent(token)}`);
    const text = await res.text(); // read once: the assertion message must not consume the body
    assert.equal(res.status, 200, text);
    const body = JSON.parse(text) as Record<string, unknown>;

    assert.equal(body.valid, true, 'the token itself is valid');
    assert.equal(
      'accountEnvelope' in body,
      false,
      'accountEnvelope must never leave the validate endpoint'
    );
    assert.equal(
      'vaultEnvelope' in body,
      false,
      'vaultEnvelope must never leave the validate endpoint'
    );
    assert.equal('email' in body, false, 'the raw email address must not be echoed');
    assert.equal(typeof body.maskedEmail, 'string', 'display form is a masked address');
    const masked = String(body.maskedEmail);
    assert.ok(masked.includes('*'), `masked address must be masked: ${masked}`);
    assert.ok(
      !masked.includes(email.split('@')[0]),
      'the full local part must not appear in the masked address'
    );
    assert.equal(typeof body.expiresAt, 'number', 'expiry stays for the countdown');
    assert.equal(typeof body.remainingSeconds, 'number', 'remaining seconds stay for the countdown');
  });
});

describe('POST /api/auth/reset-challenge', () => {
  it('releases envelopes only to both reset factors, and does not consume the token', async () => {
    const email = `challenge-${process.pid}@example.test`;
    await createAccount(email);
    const token = await issueResetToken(email);

    // Factor 2 missing: token alone must not unlock the envelopes.
    const wrong = await call('/api/auth/reset-challenge', {
      token,
      recoveryVerifier: 'X'.repeat(43),
    });
    assert.equal(wrong.status, 401, `wrong verifier must be rejected, got ${wrong.status}`);
    const wrongBody = (await wrong.json().catch(() => ({}))) as Record<string, unknown>;
    assert.equal('accountEnvelope' in wrongBody, false, 'no envelope on rejection');
    assert.equal('vaultEnvelope' in wrongBody, false, 'no envelope on rejection');

    // Both factors present: envelopes come back, byte-identical to what signup stored.
    const right = await call('/api/auth/reset-challenge', {
      token,
      recoveryVerifier: STORED_RECOVERY_VERIFIER,
    });
    const rightText = await right.text();
    assert.equal(right.status, 200, rightText);
    const rightBody = JSON.parse(rightText) as {
      accountEnvelope?: string;
      vaultEnvelope?: string;
    };
    assert.equal(rightBody.accountEnvelope, ACCOUNT_ENV, 'account envelope round-trips');
    assert.equal(rightBody.vaultEnvelope, VAULT_ENV, 'vault envelope round-trips');

    // The challenge must NOT consume the token — reset-confirm is the single use.
    const confirm = await call('/api/auth/reset-confirm', {
      token,
      newPassword: 'post-challenge-pw-1',
      recoveryVerifier: STORED_RECOVERY_VERIFIER,
      accountEnvelope: rightBody.accountEnvelope ?? '',
      vaultEnvelope: rightBody.vaultEnvelope ?? '',
    });
    const confirmText = await confirm.text();
    assert.equal(confirm.status, 200, `token must survive the challenge: ${confirmText}`);
    assert.equal((JSON.parse(confirmText) as { authenticated?: boolean }).authenticated, true);
  });
});
