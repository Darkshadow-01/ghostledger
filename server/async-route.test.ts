import assert from 'node:assert/strict';
import { after, before, describe, it } from 'node:test';
import { spawn, type ChildProcess } from 'node:child_process';
import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { DatabaseSync } from 'node:sqlite';
import { hashSecretScrypt } from './db.ts';

const projectRoot = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const dataDir = path.join('/tmp/opencode', `gl-asyncroute-${process.pid}`);
const dbPath = path.join(dataDir, 'test.db');

let child: ChildProcess;
let base = '';

interface Creds {
  seed: string;
  csrf: string;
}

async function getCreds(): Promise<Creds> {
  const res = await fetch(`${base}/api/auth/session`, { headers: { origin: base } });
  const setCookie = res.headers.get('set-cookie') || '';
  const seed = /gl_csrf_seed=([^;]+)/.exec(setCookie)?.[1] ?? '';
  const body = (await res.json()) as { csrfToken: string };
  return { seed, csrf: body.csrfToken };
}

function post(
  creds: Creds,
  route: string,
  body: Record<string, unknown>
): Promise<Response> {
  return fetch(`${base}${route}`, {
    method: 'POST',
    headers: {
      'content-type': 'application/json',
      origin: base,
      'x-csrf-token': creds.csrf,
      cookie: `gl_csrf_seed=${creds.seed}`,
    },
    body: JSON.stringify(body),
  });
}

function serverErrorCount(db: DatabaseSync): number {
  const row = db
    .prepare("SELECT COUNT(*) AS n FROM security_events WHERE event_type = 'server_error'")
    .get() as { n: number };
  return row.n;
}

/** A 500 must be JSON, carry only the generic message, and leak no internals. */
async function assertControlled500(res: Response, label: string): Promise<void> {
  assert.equal(res.status, 500, `${label}: expected 500, got ${res.status}`);
  const text = await res.text();
  const contentType = res.headers.get('content-type') || '';
  assert.ok(
    contentType.includes('application/json'),
    `${label}: expected JSON content-type, got ${contentType}`
  );
  assert.deepEqual(
    JSON.parse(text),
    { error: 'Internal server error.' },
    `${label}: body must be exactly the generic error`
  );
  for (const secret of ['scrypt', 'Invalid', 'no such table', 'password_hash', ' at ']) {
    assert.ok(!text.includes(secret), `${label}: response leaked internals: ${text}`);
  }
}

async function assertServerAlive(label: string): Promise<void> {
  const health = await fetch(`${base}/api/health`);
  assert.ok(health.ok, `${label}: server must still answer after the failure`);
}

before(async () => {
  const port = 8900 + (process.pid % 90);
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

  const creds = await getCreds();
  const res = await post(creds, '/api/auth/signup', {
    email: 'async-route@example.test',
    password: 'correct-horse-battery',
    recoveryVerifier: 'R'.repeat(43),
    accountEnvelope: '{"schema_version":5}',
    vaultEnvelope: '{"schema_version":5}',
  });
  assert.equal(res.status, 201, 'setup signup must succeed');
});

after(() => {
  child?.kill('SIGTERM');
  fs.rmSync(dataDir, { recursive: true, force: true });
});

describe('asyncRoute error handling (forced failures)', () => {
  it('turns a scrypt failure inside an async handler into a controlled 500', async () => {
    // Corrupt the stored hash with non-power-of-two N: crypto.scrypt rejects it.
    const salt = crypto.randomBytes(16).toString('base64');
    const derived = crypto.randomBytes(64).toString('base64');
    const db = new DatabaseSync(dbPath);
    db.exec(
      `UPDATE users SET password_hash = 'scrypt$1000$8$1$${salt}$${derived}' WHERE email = 'async-route@example.test'`
    );
    assert.equal(serverErrorCount(db), 0, 'no failures logged yet');
    db.close();

    const creds = await getCreds();
    const res = await post(creds, '/api/auth/signin', {
      email: 'async-route@example.test',
      password: 'correct-horse-battery',
    });
    await assertControlled500(res, 'scrypt failure');
    await assertServerAlive('after scrypt failure');

    const check = new DatabaseSync(dbPath);
    assert.ok(
      serverErrorCount(check) >= 1,
      'the failure must be logged as a server_error security event'
    );
    check.close();
  });

  it('turns a database failure inside an async handler into a controlled 500', async () => {
    const db = new DatabaseSync(dbPath);
    const healthyHash = await hashSecretScrypt('correct-horse-battery');
    db.exec(
      `UPDATE users SET password_hash = '${healthyHash}' WHERE email = 'async-route@example.test'`
    );
    const before = serverErrorCount(db);
    db.exec('DROP TABLE sessions'); // createSession will throw "no such table"
    db.close();

    const creds = await getCreds();
    const res = await post(creds, '/api/auth/signin', {
      email: 'async-route@example.test',
      password: 'correct-horse-battery',
    });
    await assertControlled500(res, 'database failure');
    await assertServerAlive('after database failure');

    const check = new DatabaseSync(dbPath);
    assert.equal(
      serverErrorCount(check),
      before + 1,
      'the database failure must be logged as a server_error security event'
    );
    check.close();
  });
});
