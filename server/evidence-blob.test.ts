/**
 * PUT/GET /api/evidence-blob — content-addressed encrypted evidence.
 *
 * The server must never learn what a blob is: these tests assert the transport contract
 * (auth, ownership, cap, idempotency) and that an account wipe takes its blobs with it.
 */
import assert from 'node:assert/strict';
import { after, before, describe, it } from 'node:test';
import { spawn, type ChildProcess } from 'node:child_process';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { DatabaseSync } from 'node:sqlite';

const projectRoot = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const dataDir = path.join('/tmp/opencode', `gl-blobs-${process.pid}`);
const dbPath = path.join(dataDir, 'test.db');

let child: ChildProcess;
let base = '';

interface Account {
  cookie: string;
  csrf: string;
  id: string;
}

async function getCreds(): Promise<{ seed: string; csrf: string }> {
  const res = await fetch(`${base}/api/auth/session`, { headers: { origin: base } });
  const seed = /gl_csrf_seed=([^;]+)/.exec(res.headers.get('set-cookie') || '')?.[1] ?? '';
  const body = (await res.json()) as { csrfToken: string };
  return { seed, csrf: body.csrfToken };
}

async function signUpAndIn(email: string): Promise<Account> {
  const creds = await getCreds();
  const headers = {
    'content-type': 'application/json',
    origin: base,
    'x-csrf-token': creds.csrf,
    cookie: `gl_csrf_seed=${creds.seed}`,
  };
  const signup = await fetch(`${base}/api/auth/signup`, {
    method: 'POST',
    headers,
    body: JSON.stringify({
      email,
      password: 'correct-horse-battery',
      recoveryVerifier: 'R'.repeat(43),
      accountEnvelope: JSON.stringify({ schema_version: 5 }),
      vaultEnvelope: JSON.stringify({ schema_version: 5 }),
    }),
  });
  assert.equal(signup.status, 201, `signup for ${email} must succeed`);
  const sign = await fetch(`${base}/api/auth/signin`, {
    method: 'POST',
    headers,
    body: JSON.stringify({ email, password: 'correct-horse-battery' }),
  });
  assert.equal(sign.status, 200, `signin for ${email} must succeed`);
  const body = (await sign.json()) as { csrfToken: string; user: { id: string } };
  const cookie = /gl_session=([^;]+)/.exec(sign.headers.get('set-cookie') || '')?.[1] ?? '';
  assert.ok(cookie, 'signin must issue a session cookie');
  return { cookie, csrf: body.csrfToken, id: body.user.id };
}

function blobHeaders(account: Account): Record<string, string> {
  return {
    'content-type': 'application/json',
    origin: base,
    'x-csrf-token': account.csrf,
    cookie: `gl_session=${account.cookie}`,
  };
}

const SHA_A = 'a'.repeat(64);
const SHA_B = 'b'.repeat(64);

function blobCount(userId: string): number {
  const db = new DatabaseSync(dbPath);
  const row = db
    .prepare('SELECT COUNT(*) AS n FROM evidence_blobs WHERE user_id = ?')
    .get(userId) as { n: number };
  db.close();
  return Number(row.n);
}

let alice: Account;
let bob: Account;

before(async () => {
  const port = 9300 + (process.pid % 50);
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
  alice = await signUpAndIn('blob-alice@example.test');
  bob = await signUpAndIn('blob-bob@example.test');
});

after(() => {
  child?.kill('SIGTERM');
  fs.rmSync(dataDir, { recursive: true, force: true });
});

describe('PUT /api/evidence-blob/:sha256', () => {
  it('stores ciphertext for the owner and returns it unchanged', async () => {
    const put = await fetch(`${base}/api/evidence-blob/${SHA_A}`, {
      method: 'PUT',
      headers: blobHeaders(alice),
      body: JSON.stringify({ ivB64: 'aXYtYnl0ZXM=', ciphertextB64: 'Y2lwaGVydGV4dA==' }),
    });
    assert.equal(put.status, 200);

    const get = await fetch(`${base}/api/evidence-blob/${SHA_A}`, {
      headers: { origin: base, cookie: `gl_session=${alice.cookie}` },
    });
    assert.equal(get.status, 200);
    assert.deepEqual(await get.json(), {
      ivB64: 'aXYtYnl0ZXM=',
      ciphertextB64: 'Y2lwaGVydGV4dA==',
    });
  });

  it('is idempotent: a retried sync does not duplicate the row', async () => {
    const put = await fetch(`${base}/api/evidence-blob/${SHA_A}`, {
      method: 'PUT',
      headers: blobHeaders(alice),
      body: JSON.stringify({ ivB64: 'aXYtYnl0ZXM=', ciphertextB64: 'Y2lwaGVydGV4dA==' }),
    });
    assert.equal(put.status, 200);
    assert.equal(blobCount(alice.id), 1, 'one row per (user, sha256)');
  });

  it('rejects a blob id that is not a SHA-256 digest', async () => {
    const res = await fetch(`${base}/api/evidence-blob/not-a-digest`, {
      method: 'PUT',
      headers: blobHeaders(alice),
      body: JSON.stringify({ ivB64: 'aXYtYnl0ZXM=', ciphertextB64: 'Y2lwaGVydGV4dA==' }),
    });
    assert.equal(res.status, 400);
  });

  it('rejects a blob over the per-blob cap with 413', async () => {
    const res = await fetch(`${base}/api/evidence-blob/${SHA_B}`, {
      method: 'PUT',
      headers: blobHeaders(alice),
      body: JSON.stringify({ ivB64: 'aXYtYnl0ZXM=', ciphertextB64: 'A'.repeat(6_000_001) }),
    });
    assert.equal(res.status, 413);
    assert.equal(blobCount(alice.id), 1, 'an oversized blob must not be stored');
  });

  it('rejects an unauthenticated upload', async () => {
    const creds = await getCreds();
    const res = await fetch(`${base}/api/evidence-blob/${SHA_B}`, {
      method: 'PUT',
      headers: {
        'content-type': 'application/json',
        origin: base,
        'x-csrf-token': creds.csrf,
        cookie: `gl_csrf_seed=${creds.seed}`,
      },
      body: JSON.stringify({ ivB64: 'aXYtYnl0ZXM=', ciphertextB64: 'Y2lwaGVydGV4dA==' }),
    });
    assert.equal(res.status, 401);
  });
});

describe('GET /api/evidence-blob/:sha256', () => {
  it("hides another account's blob behind a 404, not a 403", async () => {
    const res = await fetch(`${base}/api/evidence-blob/${SHA_A}`, {
      headers: { origin: base, cookie: `gl_session=${bob.cookie}` },
    });
    assert.equal(res.status, 404, 'existence must not be confirmed across accounts');
  });

  it('returns 404 for a digest nobody stored', async () => {
    const res = await fetch(`${base}/api/evidence-blob/${'c'.repeat(64)}`, {
      headers: { origin: base, cookie: `gl_session=${alice.cookie}` },
    });
    assert.equal(res.status, 404);
  });
});

describe('account wipe', () => {
  it('cascades: deleting the account removes its blobs', async () => {
    const res = await fetch(`${base}/api/account`, {
      method: 'DELETE',
      headers: blobHeaders(alice),
      body: JSON.stringify({ password: 'correct-horse-battery', confirmationText: 'DELETE' }),
    });
    assert.equal(res.status, 200);
    assert.equal(blobCount(alice.id), 0, 'blobs must not outlive the account');
  });
});
