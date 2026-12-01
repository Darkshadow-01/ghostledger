/**
 * Stage 1 end-to-end gate (G2) — real HTTP against a real server on a temp DB.
 *
 *   signup -> MFA enroll -> sign-in requires code -> v2 zero-plaintext SQLite check
 *   -> session revoke (old cookie 401) -> reset-request (no token in JSON, outbox
 *   round-trip) -> account delete
 *
 * Batch queue + before/after evidence are client-only: covered by unit tests (D5).
 *
 * Rate-limit budget (api_auth = 12 req/15min/IP): signup, signin, reset-request x2,
 * reset-validate, account delete = 6. Challenge calls use the separate api_mfa bucket.
 *
 * Run: npx tsx tasks/e2e-stage1.ts
 */
import assert from 'node:assert/strict';
import { spawn, type ChildProcess } from 'node:child_process';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { DatabaseSync } from 'node:sqlite';
import { totp } from '../server/totp.ts';

const projectRoot = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
// Distinct from the unit-test range (8900-8959) so a stray test server never collides.
const PORT = 8960 + (process.pid % 30);
const BASE = `http://localhost:${PORT}`;

const EMAIL = `e2e-stage1-${process.pid}@ghostledger.test`;
const UNKNOWN_EMAIL = `nobody-${process.pid}@ghostledger.test`;
const PASSWORD = 'correct-horse-battery';
const RECOVERY_VERIFIER = 'R'.repeat(43);
const ACCOUNT_ENV = JSON.stringify({ schema_version: 5 });
const VAULT_ENV = JSON.stringify({ schema_version: 5, profile: null, records: {}, audit_log: [] });
const PII_COLUMNS = ['first_name', 'last_name', 'city', 'state'];

interface Auth {
  cookie: string;
  csrf: string;
}

const dataDir = path.join('/tmp/opencode', `gl-e2e-stage1-${process.pid}`);
const dbPath = path.join(dataDir, 'e2e.db');
const outboxPath = path.join(dataDir, 'outbox.ndjson');
let child: ChildProcess | null = null;
let steps = 0;

function step(label: string): void {
  steps += 1;
  console.log(`  ${String(steps).padStart(2, ' ')}. ${label}`);
}

/**
 * Response bodies can only be consumed once; cache the read so assertions and
 * callers can both use the same Response.
 */
const bodyReads = new WeakMap<Response, Promise<string>>();

async function responseText(res: Response): Promise<string> {
  let pending = bodyReads.get(res);
  if (!pending) {
    pending = res.text();
    bodyReads.set(res, pending);
  }
  return pending;
}

async function json(res: Response): Promise<Record<string, unknown>> {
  return JSON.parse(await responseText(res)) as Record<string, unknown>;
}

/** Anonymous bootstrap: fresh gl_csrf_seed + pre-auth csrfToken (no cookies sent). */
async function freshSeed(): Promise<Auth> {
  const res = await fetch(`${BASE}/api/auth/session`, { headers: { origin: BASE } });
  const seedCookie = res.headers
    .getSetCookie()
    .find((c) => c.startsWith('gl_csrf_seed='))?.split(';')[0];
  assert.ok(seedCookie, 'anonymous bootstrap must issue a pre-auth CSRF seed');
  return { cookie: seedCookie, csrf: ((await json(res)) as { csrfToken: string }).csrfToken };
}

async function call(
  pathname: string,
  options: { method?: string; body?: unknown; auth?: Auth } = {}
): Promise<Response> {
  const headers: Record<string, string> = { origin: BASE };
  const auth = options.auth;
  if (auth?.csrf) headers['x-csrf-token'] = auth.csrf;
  if (auth?.cookie) headers.cookie = auth.cookie;
  if (options.body !== undefined) headers['content-type'] = 'application/json';
  return fetch(`${BASE}${pathname}`, {
    method: options.method ?? (options.body === undefined ? 'GET' : 'POST'),
    headers,
    body: options.body === undefined ? undefined : JSON.stringify(options.body),
  });
}

function sessionFrom(res: Response, csrfToken: string): Auth {
  const raw = res.headers.getSetCookie().find((c) => c.startsWith('gl_session='))?.split(';')[0];
  assert.ok(raw, 'expected a gl_session cookie');
  return { cookie: raw, csrf: csrfToken };
}

function readOutboxToken(email: string): Promise<string> {
  const deadline = Date.now() + 5_000;
  const poll = async (): Promise<string> => {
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
      /* outbox not written yet */
    }
    if (Date.now() > deadline) throw new Error(`no reset message for ${email} in outbox`);
    await new Promise((r) => setTimeout(r, 100));
    return poll();
  };
  return poll();
}

function stopServer(): void {
  if (child && child.exitCode === null) child.kill('SIGTERM');
  child = null;
}

async function main(): Promise<void> {
  fs.mkdirSync(dataDir, { recursive: true, mode: 0o700 });

  child = spawn(path.join(projectRoot, 'node_modules/.bin/tsx'), ['server.ts'], {
    cwd: projectRoot,
    env: {
      ...process.env,
      NODE_ENV: 'production',
      PORT: String(PORT),
      APP_URL: BASE,
      DB_PATH: dbPath,
      MAIL_OUTBOX_PATH: outboxPath,
      MFA_ENCRYPTION_KEY: 'ghostledger-test-mfa-key-0123456789-abcdefghijklmnop',
      // Deliberately NOT set: a fresh DB must migrate through the v2 audit silently.
    },
    stdio: ['ignore', 'pipe', 'pipe'],
  });
  let log = '';
  child.stdout?.on('data', (c: Buffer) => (log += c.toString()));
  child.stderr?.on('data', (c: Buffer) => (log += c.toString()));

  const deadline = Date.now() + 60_000;
  for (;;) {
    try {
      if ((await fetch(`${BASE}/api/health`)).ok) break;
    } catch {
      /* not up yet */
    }
    if (Date.now() > deadline) throw new Error(`server never ready:\n${log}`);
    await new Promise((r) => setTimeout(r, 300));
  }

  // --- 1. signup -------------------------------------------------------------------
  step('signup issues an HttpOnly session (no PII fields exist to send)');
  let seed = await freshSeed();
  const signupRes = await call('/api/auth/signup', {
    body: {
      email: EMAIL,
      password: PASSWORD,
      recoveryVerifier: RECOVERY_VERIFIER,
      accountEnvelope: ACCOUNT_ENV,
      vaultEnvelope: VAULT_ENV,
    },
    auth: seed,
  });
  assert.equal(signupRes.status, 201, `signup failed: ${await responseText(signupRes)}`);
  const signupBody = await json(signupRes);
  let sessionA = sessionFrom(signupRes, String(signupBody.csrfToken));
  seed = await freshSeed(); // signup may rotate the seed; re-read anonymously

  // --- 2. MFA enroll ---------------------------------------------------------------
  step('mfa/setup stores an unverified secret; mfa/enable proves it with a live TOTP');
  const setupRes = await call('/api/auth/mfa/setup', { method: 'POST', body: {}, auth: sessionA });
  assert.equal(setupRes.status, 200, await responseText(setupRes));
  const setupBody = await json(setupRes);
  const secret = String(setupBody.secret);
  assert.match(secret, /^[A-Z2-7]{32}$/);
  assert.ok(String(setupBody.otpauthUri).startsWith('otpauth://totp/'));

  const enableRes = await call('/api/auth/mfa/enable', {
    body: { code: totp(secret, Date.now()) },
    auth: sessionA,
  });
  assert.equal(enableRes.status, 200, await responseText(enableRes));
  const enableBody = await json(enableRes);
  const recoveryCodes = enableBody.recoveryCodes as string[];
  assert.equal(recoveryCodes.length, 10, 'ten single-use recovery codes');

  // --- 3. sign-in requires the second factor ---------------------------------------
  step('signin returns mfaRequired with NO session cookie until the challenge passes');
  seed = await freshSeed();
  const signinRes = await call('/api/auth/signin', {
    body: { email: EMAIL, password: PASSWORD },
    auth: seed,
  });
  assert.equal(signinRes.status, 200, await responseText(signinRes));
  const signinBody = await json(signinRes);
  assert.equal(signinBody.mfaRequired, true, 'second factor must gate session issuance');
  assert.equal(
    signinRes.headers.getSetCookie().some((c) => c.startsWith('gl_session=')),
    false,
    'no session cookie before the challenge is solved'
  );
  const challengeToken = String(signinBody.challengeToken);
  assert.ok(challengeToken.length >= 32);

  step('wrong code is rejected without consuming the challenge; right code signs in');
  const wrongRes = await call('/api/auth/mfa/challenge', {
    body: { challengeToken, code: '000000' },
    auth: seed,
  });
  // '000000' could theoretically be valid in the current window (~3e-6); accept only
  // 401 (normal) or 200 (astronomically unlikely) and re-challenge in the latter case.
  assert.ok(
    wrongRes.status === 401 || wrongRes.status === 200,
    `unexpected challenge status ${wrongRes.status}: ${await responseText(wrongRes)}`
  );
  let sessionB: Auth;
  if (wrongRes.status === 401) {
    assert.equal(
      wrongRes.headers.getSetCookie().some((c) => c.startsWith('gl_session=')),
      false,
      'a failed challenge must not issue a session'
    );
    const rightRes = await call('/api/auth/mfa/challenge', {
      body: { challengeToken, code: totp(secret, Date.now()) },
      auth: seed,
    });
    assert.equal(rightRes.status, 200, await responseText(rightRes));
    const rightBody = await json(rightRes);
    assert.equal(rightBody.authenticated, true);
    sessionB = sessionFrom(rightRes, String(rightBody.csrfToken));
  } else {
    // 000000 happened to be live: the first attempt consumed the challenge.
    const freshSignin = await call('/api/auth/signin', {
      body: { email: EMAIL, password: PASSWORD },
      auth: seed,
    });
    const freshBody = await json(freshSignin);
    const freshToken = String(freshBody.challengeToken);
    const retry = await call('/api/auth/mfa/challenge', {
      body: { challengeToken: freshToken, code: totp(secret, Date.now()) },
      auth: seed,
    });
    assert.equal(retry.status, 200, await responseText(retry));
    sessionB = sessionFrom(retry, String((await json(retry)).csrfToken));
  }

  const replayRes = await call('/api/auth/mfa/challenge', {
    body: { challengeToken, code: totp(secret, Date.now()) },
    auth: seed,
  });
  assert.equal(replayRes.status, 401, 'challenge tokens are single-use');

  // --- 4. v2 zero-plaintext SQLite check -------------------------------------------
  step('v2: users table has zero PII columns; schema SQL and raw bytes are clean');
  {
    const db = new DatabaseSync(dbPath, { readOnly: true });
    try {
      const userVersion = (db.prepare('PRAGMA user_version').get() as { user_version: number })
        .user_version;
      assert.ok(userVersion >= 2, `user_version ${userVersion} must be >= 2 (v2 ran)`);

      const cols = (
        db.prepare('PRAGMA table_info(users)').all() as Array<{ name: string }>
      ).map((c) => c.name);
      for (const pii of PII_COLUMNS) {
        assert.ok(!cols.includes(pii), `${pii} column must be dropped`);
      }
      assert.ok(cols.includes('password_hash'), 'credentials must survive');
      assert.ok(cols.includes('vault_envelope'), 'envelopes must survive');

      const schemaSql = String(
        (
          db.prepare(`SELECT sql FROM sqlite_master WHERE name = 'users'`).get() as { sql: string }
        ).sql
      );
      for (const pii of PII_COLUMNS) {
        assert.ok(!schemaSql.includes(pii), `stored schema must not mention ${pii}`);
      }
    } finally {
      db.close();
    }

    // Raw byte-grep across main DB + WAL: secrets never hit disk in plaintext.
    const files = [dbPath, `${dbPath}-wal`].filter((f) => fs.existsSync(f));
    assert.ok(files.length >= 1, 'DB file must exist');
    const blob = Buffer.concat(files.map((f) => fs.readFileSync(f)));
    assert.ok(!blob.includes(Buffer.from(PASSWORD)), 'plaintext password must not be on disk');
    assert.ok(
      !blob.includes(Buffer.from(RECOVERY_VERIFIER)),
      'plaintext recovery verifier must not be on disk'
    );
    assert.ok(blob.includes(Buffer.from(EMAIL)), 'sanity: account email is on disk');
  }

  // --- 5. session revoke -----------------------------------------------------------
  step('two live sessions; revoking others kills the old cookie and keeps the current one');
  const listRes = await call('/api/auth/sessions', { auth: sessionB });
  assert.equal(listRes.status, 200, await responseText(listRes));
  const listed = (await json(listRes)).sessions as Array<{ id: string; current: boolean }>;
  assert.ok(listed.length >= 2, `expected >= 2 sessions, got ${listed.length}`);
  assert.equal(listed.filter((s) => s.current).length, 1, 'exactly one current session');

  const revokeRes = await call('/api/auth/sessions', { method: 'DELETE', auth: sessionB });
  assert.equal(revokeRes.status, 200, await responseText(revokeRes));
  const revoked = (await json(revokeRes)).revoked as number;
  assert.ok(revoked >= 1, `must revoke session A, got ${revoked}`);

  const deadRes = await call('/api/auth/sessions', { auth: sessionA });
  assert.equal(deadRes.status, 401, 'the revoked cookie must be rejected immediately');
  const aliveRes = await call('/api/auth/sessions', { auth: sessionB });
  assert.equal(aliveRes.status, 200, 'the current session must keep working');

  // --- 6. reset-request: no enumeration, no token in JSON, outbox round-trip -------
  step('reset-request returns generic {ok:true} for known AND unknown email, no token');
  seed = await freshSeed();
  const knownRes = await call('/api/auth/reset-request', { body: { email: EMAIL }, auth: seed });
  assert.equal(knownRes.status, 200, await responseText(knownRes));
  const knownText = await responseText(knownRes);
  assert.deepEqual(JSON.parse(knownText), { ok: true }, 'known email: generic body only');
  assert.ok(!knownText.includes('reset_token'), 'token must never appear in the response');
  assert.ok(!knownText.includes(EMAIL), 'response must not echo the address');

  seed = await freshSeed();
  const unknownRes = await call('/api/auth/reset-request', {
    body: { email: UNKNOWN_EMAIL },
    auth: seed,
  });
  assert.equal(unknownRes.status, 200, await responseText(unknownRes));
  assert.equal(
    await responseText(unknownRes),
    knownText,
    'known and unknown addresses must be indistinguishable'
  );

  step('outbox carries the token; reset-validate accepts it (round-trip)');
  const token = await readOutboxToken(EMAIL);
  assert.ok(token.length >= 32, 'outbox must carry a real token');
  const validateRes = await call(`/api/auth/reset-validate?token=${encodeURIComponent(token)}`);
  assert.equal(validateRes.status, 200, await responseText(validateRes));
  const validateBody = await json(validateRes);
  assert.equal(validateBody.valid, true);
  assert.equal(validateBody.email, undefined, 'raw email must not be echoed');
  assert.equal(
    validateBody.accountEnvelope,
    undefined,
    'envelopes must never leave validate (P0-1)'
  );
  assert.equal(
    validateBody.vaultEnvelope,
    undefined,
    'envelopes must never leave validate (P0-1)'
  );
  assert.match(String(validateBody.maskedEmail), /^\S\*\*\*@/, 'masked address for display');

  // --- 7. account delete -----------------------------------------------------------
  step('account delete purges the row; every cookie is dead afterwards');
  const deleteRes = await call('/api/account', {
    method: 'DELETE',
    body: { password: PASSWORD, confirmationText: 'DELETE' },
    auth: sessionB,
  });
  assert.equal(deleteRes.status, 200, await responseText(deleteRes));
  assert.equal((await json(deleteRes)).ok, true);

  const postDeleteProbe = await call('/api/auth/sessions', { auth: sessionB });
  assert.equal(postDeleteProbe.status, 401, 'deleted account must not authenticate');

  const db = new DatabaseSync(dbPath, { readOnly: true });
  try {
    const users = (db.prepare('SELECT COUNT(*) AS n FROM users').get() as { n: number }).n;
    assert.equal(users, 0, 'users table must be empty after delete');
  } finally {
    db.close();
  }

  console.log(`\ne2e-stage1 PASSED — ${steps} steps, 0 failures.`);
}

try {
  await main();
} catch (err) {
  console.error('\ne2e-stage1 FAILED:', err instanceof Error ? err.message : err);
  process.exitCode = 1;
} finally {
  stopServer();
  fs.rmSync(dataDir, { recursive: true, force: true });
}
