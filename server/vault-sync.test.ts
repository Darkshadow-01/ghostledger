import assert from 'node:assert/strict';
import { after, before, describe, it } from 'node:test';
import { spawn, type ChildProcess } from 'node:child_process';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { DatabaseSync } from 'node:sqlite';

const projectRoot = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const dataDir = path.join('/tmp/opencode', `gl-vaultsync-${process.pid}`);
const dbPath = path.join(dataDir, 'test.db');

let child: ChildProcess;
let base = '';
let creds = { seed: '', csrf: '' };
let sessionCookie = '';
let sessionCsrf = '';

async function getCreds(): Promise<{ seed: string; csrf: string }> {
  const res = await fetch(`${base}/api/auth/session`, { headers: { origin: base } });
  const seed = /gl_csrf_seed=([^;]+)/.exec(res.headers.get('set-cookie') || '')?.[1] ?? '';
  const body = (await res.json()) as { csrfToken: string };
  return { seed, csrf: body.csrfToken };
}

function storedAccountEnvelope(): string {
  const db = new DatabaseSync(dbPath);
  const row = db
    .prepare("SELECT account_envelope FROM users WHERE email = 'vault-sync@example.test'")
    .get() as { account_envelope: string };
  db.close();
  return row.account_envelope;
}

before(async () => {
  const port = 8850 + (process.pid % 40);
  base = `http://localhost:${port}`;
  fs.mkdirSync(dataDir, { recursive: true });

  child = spawn(path.join(projectRoot, 'node_modules/.bin/tsx'), ['server.ts'], {
    cwd: projectRoot,
    env: {
      ...process.env,
      NODE_ENV: 'production',
      PORT: String(port),
      APP_URL: base,
      DB_PATH: dbPath,
      TRUST_PROXY: 'false',
      ENFORCE_HTTPS: 'false',
      MFA_ENCRYPTION_KEY: 'ghostledger-test-mfa-key-0123456789-abcdefghijklmnop',
    },
    stdio: ['ignore', 'pipe', 'pipe'],
  });
  let log = '';
  child.stdout?.on('data', (c: Buffer) => (log += c.toString()));
  child.stderr?.on('data', (c: Buffer) => (log += c.toString()));
  const deadline = Date.now() + 60_000;
  for (;;) {
    try {
      if ((await fetch(`${base}/api/health`)).ok) break;
    } catch {
      /* not up yet */
    }
    if (Date.now() > deadline) throw new Error(`server never became ready:\n${log}`);
    await new Promise((r) => setTimeout(r, 300));
  }

  creds = await getCreds();
  const signup = await fetch(`${base}/api/auth/signup`, {
    method: 'POST',
    headers: {
      'content-type': 'application/json',
      origin: base,
      'x-csrf-token': creds.csrf,
      cookie: `gl_csrf_seed=${creds.seed}`,
    },
    body: JSON.stringify({
      email: 'vault-sync@example.test',
      password: 'correct-horse-battery',
      recoveryVerifier: 'R'.repeat(43),
      accountEnvelope: JSON.stringify({ schema_version: 5, iterations: 210000 }),
      vaultEnvelope: JSON.stringify({ schema_version: 5 }),
    }),
  });
  assert.equal(signup.status, 201, 'setup signup must succeed');
  const sign = await fetch(`${base}/api/auth/signin`, {
    method: 'POST',
    headers: {
      'content-type': 'application/json',
      origin: base,
      'x-csrf-token': creds.csrf,
      cookie: `gl_csrf_seed=${creds.seed}`,
    },
    body: JSON.stringify({
      email: 'vault-sync@example.test',
      password: 'correct-horse-battery',
    }),
  });
  assert.equal(sign.status, 200, 'setup signin must succeed');
  const signinBody = (await sign.json()) as { csrfToken: string };
  sessionCsrf = signinBody.csrfToken;
  sessionCookie =
    /gl_session=([^;]+)/.exec(sign.headers.get('set-cookie') || '')?.[1] ?? '';
  assert.ok(sessionCookie, 'signin must issue a session cookie');
  creds = await getCreds();
});

after(() => {
  child?.kill('SIGTERM');
  fs.rmSync(dataDir, { recursive: true, force: true });
});

describe('PUT /api/vault account envelope (KDF upgrade seam)', () => {
  async function putVault(body: Record<string, unknown>): Promise<Response> {
    return fetch(`${base}/api/vault`, {
      method: 'PUT',
      headers: {
        'content-type': 'application/json',
        origin: base,
        'x-csrf-token': sessionCsrf,
        cookie: `gl_session=${sessionCookie}`,
      },
      body: JSON.stringify(body),
    });
  }

  it('persists a supplied account envelope', async () => {
    const upgraded = JSON.stringify({
      schema_version: 5,
      iterations: 600000,
      password_iterations: 600000,
      recovery_iterations: 210000,
    });
    const res = await putVault({
      vaultEnvelope: JSON.stringify({ schema_version: 5 }),
      accountEnvelope: upgraded,
    });
    assert.equal(res.status, 200);
    assert.equal(storedAccountEnvelope(), upgraded, 'account envelope must be replaced');
  });

  it('leaves the stored account envelope untouched when omitted', async () => {
    const before = storedAccountEnvelope();
    const res = await putVault({ vaultEnvelope: JSON.stringify({ schema_version: 5 }) });
    assert.equal(res.status, 200);
    assert.equal(storedAccountEnvelope(), before, 'ordinary vault syncs must not rewrite it');
  });

  it('rejects a malformed account envelope instead of storing it', async () => {
    const before = storedAccountEnvelope();
    const res = await putVault({
      vaultEnvelope: JSON.stringify({ schema_version: 5 }),
      accountEnvelope: 'not-json-at-all',
    });
    assert.equal(res.status, 400);
    assert.equal(storedAccountEnvelope(), before, 'malformed input must not be persisted');
  });
});

describe('zero-knowledge user payload (P0-2)', () => {
  async function sessionUser(): Promise<Record<string, unknown>> {
    const res = await fetch(`${base}/api/auth/session`, {
      headers: { origin: base, cookie: `gl_session=${sessionCookie}` },
    });
    const body = (await res.json()) as { user?: Record<string, unknown> };
    assert.ok(body.user, 'authenticated session must expose the user');
    return body.user;
  }

  it('GET /api/auth/session returns a user with exactly the non-PII keys', async () => {
    const user = await sessionUser();
    assert.deepEqual(Object.keys(user).sort(), [
      'accountEnvelope',
      'email',
      'id',
      'vaultEnvelope',
    ]);
  });

  it('ignores legacy PII fields in PUT /api/vault and keeps none at rest', async () => {
    const res = await fetch(`${base}/api/vault`, {
      method: 'PUT',
      headers: {
        'content-type': 'application/json',
        origin: base,
        'x-csrf-token': sessionCsrf,
        cookie: `gl_session=${sessionCookie}`,
      },
      body: JSON.stringify({
        vaultEnvelope: JSON.stringify({ schema_version: 5 }),
        firstName: 'Plaintext',
        lastName: 'Leakward',
        city: 'Nowheresville',
        state: 'XX',
      }),
    });
    const bodyText = await res.text();
    assert.equal(res.status, 200, `PII fields must be ignored, not fatal: ${bodyText}`);

    const user = (JSON.parse(bodyText) as { user: Record<string, unknown> }).user;
    assert.deepEqual(Object.keys(user).sort(), [
      'accountEnvelope',
      'email',
      'id',
      'vaultEnvelope',
    ]);

    const db = new DatabaseSync(dbPath, { readOnly: true });
    const cols = (db.prepare('PRAGMA table_info(users)').all() as Array<{ name: string }>).map(
      (c) => c.name
    );
    db.close();
    for (const col of ['first_name', 'last_name', 'city', 'state']) {
      assert.ok(!cols.includes(col), `server must not keep a plaintext ${col} column`);
    }
  });
});

describe('recheck alert preferences (Stage 2.6 Wave B zero-knowledge seam)', () => {
  async function putVaultFields(body: Record<string, unknown>): Promise<Response> {
    return fetch(`${base}/api/vault`, {
      method: 'PUT',
      headers: {
        'content-type': 'application/json',
        origin: base,
        'x-csrf-token': sessionCsrf,
        cookie: `gl_session=${sessionCookie}`,
      },
      body: JSON.stringify({ vaultEnvelope: JSON.stringify({ schema_version: 5 }), ...body }),
    });
  }

  async function getAlerts(): Promise<{ status: number; enabled: unknown }> {
    const res = await fetch(`${base}/api/recheck-alerts`, {
      headers: { origin: base, cookie: `gl_session=${sessionCookie}` },
    });
    const body = (await res.json()) as { recheckAlertsEnabled: unknown };
    return { status: res.status, enabled: body.recheckAlertsEnabled };
  }

  function storedRecheck(): { enabled: number; next: number | null; last: number | null } {
    const db = new DatabaseSync(dbPath, { readOnly: true });
    const row = db
      .prepare(
        'SELECT recheck_alerts_enabled, next_recheck_at, last_digest_sent_at FROM users WHERE email = ?'
      )
      .get('vault-sync@example.test') as {
      recheck_alerts_enabled: number;
      next_recheck_at: number | null;
      last_digest_sent_at: number | null;
    };
    db.close();
    return { enabled: row.recheck_alerts_enabled, next: row.next_recheck_at, last: row.last_digest_sent_at };
  }

  const PAST = 1_700_000_000_000;

  it('defaults to opted-out on GET', async () => {
    const got = await getAlerts();
    assert.equal(got.status, 200);
    assert.equal(got.enabled, false, 'recheck alerts must be opt-in (default off)');
    assert.equal(storedRecheck().enabled, 0);
  });

  it('stores an enabled flag + valid integer timestamp; GET reflects it', async () => {
    const res = await putVaultFields({ recheckAlertsEnabled: true, nextRecheckAt: PAST });
    assert.equal(res.status, 200);
    const stored = storedRecheck();
    assert.equal(stored.enabled, 1);
    assert.equal(stored.next, PAST, 'the bare integer timestamp crosses the wire unchanged');
    assert.equal((await getAlerts()).enabled, true);
  });

  it('rejects invalid timestamps with 400 and mutates nothing', async () => {
    const before = storedRecheck();
    for (const bad of ['1700000000000', -1, 1.5, 4_102_444_800_001, Number.MAX_SAFE_INTEGER + 2]) {
      const res = await putVaultFields({ recheckAlertsEnabled: true, nextRecheckAt: bad });
      assert.equal(res.status, 400, `invalid nextRecheckAt ${String(bad)} must be rejected`);
    }
    assert.deepEqual(storedRecheck(), before, 'a rejected PUT must not touch scheduling state');
  });

  it('disabling clears both timestamps even when a timestamp rides along', async () => {
    const res = await putVaultFields({ recheckAlertsEnabled: false, nextRecheckAt: PAST });
    assert.equal(res.status, 200);
    const stored = storedRecheck();
    assert.equal(stored.enabled, 0, 'flag flips off');
    assert.equal(stored.next, null, 'opt-out clears next_recheck_at');
    assert.equal(stored.last, null, 'opt-out clears last_digest_sent_at');
    assert.equal((await getAlerts()).enabled, false);
  });
});
