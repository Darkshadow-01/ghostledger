import assert from 'node:assert/strict';
import { after, before, describe, it } from 'node:test';
import { spawn, type ChildProcess } from 'node:child_process';
import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { DatabaseSync } from 'node:sqlite';
import { base32Decode, totp } from './totp.ts';

/**
 * P1-2 MFA + session management.
 *
 * Two independent rate-limit buckets gate these routes — api_auth (12/15min/IP) and
 * api_mfa (10/15min/IP, challenge route only) — so each group spawns its own server to
 * get a clean bucket: one group's 429 test would otherwise poison every later group.
 *
 * Cookie discipline (same as vault-sync.test.ts):
 *   pre-auth routes  -> gl_csrf_seed + bootstrap csrf  (`seedAuth`)
 *   authenticated   -> gl_session + session csrf      (`sessionAuth`)
 */
const projectRoot = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const PORT_BASE = 8900 + (process.pid % 60);

const ACCOUNT_ENV = JSON.stringify({ schema_version: 5 });
const VAULT_ENV = JSON.stringify({ schema_version: 5, profile: null, records: {}, audit_log: [] });
const VERIFIER = 'R'.repeat(43);
const PASSWORD = 'correct-horse-battery';

interface Auth {
  cookie: string;
  csrf: string;
}

interface TestServer {
  base: string;
  dbPath: string;
  child: ChildProcess;
  log: string;
  seed: Auth;
  session: Auth;
}

const live: TestServer[] = [];

function seedAuth(server: TestServer): Auth {
  return server.seed;
}
function sessionAuth(server: TestServer): Auth {
  return server.session;
}

async function spawnServer(label: string, slot: number): Promise<TestServer> {
  const port = PORT_BASE + slot;
  const dataDir = path.join('/tmp/opencode', `gl-mfa-${label}-${process.pid}`);
  fs.mkdirSync(dataDir, { recursive: true, mode: 0o700 });
  const base = `http://localhost:${port}`;
  const dbPath = path.join(dataDir, 'test.db');

  const child = spawn(path.join(projectRoot, 'node_modules/.bin/tsx'), ['server.ts'], {
    cwd: projectRoot,
    env: {
      ...process.env,
      NODE_ENV: 'production',
      PORT: String(port),
      APP_URL: base,
      DB_PATH: dbPath,
      MAIL_OUTBOX_PATH: path.join(dataDir, 'outbox.ndjson'),
      MFA_ENCRYPTION_KEY: 'ghostledger-test-mfa-key-0123456789-abcdefghijklmnop',
      GL_ALLOW_UNVERIFIED_PII_DROP: 'true',
    },
    stdio: ['ignore', 'pipe', 'pipe'],
  });
  const server: TestServer = {
    base,
    dbPath,
    child,
    log: '',
    seed: { cookie: '', csrf: '' },
    session: { cookie: '', csrf: '' },
  };
  child.stdout?.on('data', (c: Buffer) => (server.log += c.toString()));
  child.stderr?.on('data', (c: Buffer) => (server.log += c.toString()));
  live.push(server);

  const deadline = Date.now() + 60_000;
  for (;;) {
    try {
      if ((await fetch(`${base}/api/health`)).ok) break;
    } catch {
      /* not up yet */
    }
    if (Date.now() > deadline) throw new Error(`${label}: server never ready:\n${server.log}`);
    await new Promise((r) => setTimeout(r, 300));
  }
  await refreshSeed(server);
  return server;
}

function stopServer(server: TestServer): void {
  server.child.kill('SIGTERM');
  fs.rmSync(path.dirname(server.dbPath), { recursive: true, force: true });
  const idx = live.indexOf(server);
  if (idx >= 0) live.splice(idx, 1);
}

async function refreshSeed(server: TestServer): Promise<void> {
  const res = await fetch(`${server.base}/api/auth/session`, { headers: { origin: server.base } });
  const seedCookie = res.headers
    .getSetCookie()
    .find((c) => c.startsWith('gl_csrf_seed='))?.split(';')[0];
  server.seed = {
    cookie: seedCookie ?? '',
    csrf: ((await res.json()) as { csrfToken: string }).csrfToken,
  };
}

async function call(
  server: TestServer,
  pathname: string,
  options: { method?: string; body?: unknown; auth?: Auth } = {}
): Promise<Response> {
  const auth = options.auth ?? seedAuth(server);
  const headers: Record<string, string> = { origin: server.base };
  if (auth.csrf) headers['x-csrf-token'] = auth.csrf;
  if (auth.cookie) headers.cookie = auth.cookie;
  if (options.body !== undefined) headers['content-type'] = 'application/json';
  return fetch(`${server.base}${pathname}`, {
    method: options.method ?? (options.body === undefined ? 'GET' : 'POST'),
    headers,
    body: options.body === undefined ? undefined : JSON.stringify(options.body),
  });
}

/**
 * Response bodies can only be consumed once, but assertions want the text as their
 * failure message *and* the caller wants the parsed body. Cache the read per Response.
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

function useSession(server: TestServer, setCookie: string[], csrfToken: string): void {
  const raw = setCookie.find((c) => c.startsWith('gl_session='))?.split(';')[0];
  assert.ok(raw, 'expected a gl_session cookie');
  server.session = { cookie: raw, csrf: csrfToken };
}

async function signup(server: TestServer, email: string): Promise<void> {
  const res = await call(server, '/api/auth/signup', {
    body: {
      email,
      password: PASSWORD,
      recoveryVerifier: VERIFIER,
      accountEnvelope: ACCOUNT_ENV,
      vaultEnvelope: VAULT_ENV,
    },
  });
  assert.equal(res.status, 201, `signup failed: ${await responseText(res)}`);
  const body = await json(res);
  useSession(server, res.headers.getSetCookie(), String(body.csrfToken));
  await refreshSeed(server);
}

async function signin(
  server: TestServer,
  email: string
): Promise<{ status: number; body: Record<string, unknown>; setCookie: string[] }> {
  const res = await call(server, '/api/auth/signin', { body: { email, password: PASSWORD } });
  return { status: res.status, body: await json(res), setCookie: res.headers.getSetCookie() };
}

function readRows(dbPath: string, sql: string): Array<Record<string, unknown>> {
  const db = new DatabaseSync(dbPath, { readOnly: true });
  try {
    return db.prepare(sql).all() as Array<Record<string, unknown>>;
  } finally {
    db.close();
  }
}

after(() => {
  for (const server of [...live]) stopServer(server);
});

// =============================================================================================

describe('MFA enrollment and challenge', () => {
  let server: TestServer;
  let secret = '';
  let challengeToken = '';
  let ownerSession: Auth;
  const OWNER = `mfa-owner-${process.pid}@fuzz.test`;
  const RECOVERY_USER = `mfa-rcpt-${process.pid}@fuzz.test`;

  before(async () => {
    server = await spawnServer('mfa', 0);
    await signup(server, OWNER);
    ownerSession = sessionAuth(server);
  });
  after(() => stopServer(server));

  it('setup issues a 160-bit base32 secret + manual-entry URI but does NOT enable MFA', async () => {
    const res = await call(server, '/api/auth/mfa/setup', {
      method: 'POST',
      body: {},
      auth: sessionAuth(server),
    });
    assert.equal(res.status, 200, await responseText(res));
    const body = await json(res);
    secret = String(body.secret);
    assert.match(secret, /^[A-Z2-7]{32}$/, '20-byte secret in base32');
    assert.ok(String(body.otpauthUri).startsWith('otpauth://totp/'), String(body.otpauthUri));

    const rows = readRows(server.dbPath, 'SELECT * FROM user_mfa');
    assert.equal(rows.length, 1, 'secret must be stored');
    assert.equal(rows[0].enabled_at, null, 'enrolled but not yet verified');
    assert.equal(
      JSON.stringify(rows).includes(secret),
      false,
      'the base32 secret itself must not sit in a plain column'
    );

    // Not enabled yet -> sign-in still follows the password-only path.
    const sign = await signin(server, OWNER);
    assert.equal(sign.status, 200);
    assert.equal(sign.body.mfaRequired, undefined, 'unverified enrollment must not gate sign-in');
    assert.equal(sign.body.authenticated, true);
  });

  it('stores the enrolled TOTP secret as v1: ciphertext, never raw key bytes', async () => {
    const rows = readRows(server.dbPath, 'SELECT * FROM user_mfa');
    assert.equal(rows.length, 1, 'secret must be stored');
    const stored = String(rows[0].secret_b64);
    assert.ok(
      stored.startsWith('v1:'),
      `secret_b64 must be versioned ciphertext (v1:iv:tag:ct), got: ${stored.slice(0, 16)}…`
    );
    const rawKey = Buffer.from(base32Decode(secret)).toString('base64');
    assert.notEqual(stored, rawKey, 'raw base64 key bytes must never sit in the column');
    assert.ok(
      !stored.includes(rawKey),
      'raw key bytes must not appear anywhere inside the stored column'
    );
  });

  it('enable refuses a code from outside the window and mints no recovery codes', async () => {
    const stale = totp(secret, Date.now() + 60 * 60_000); // one hour away: always outside ±1 step
    const res = await call(server, '/api/auth/mfa/enable', {
      body: { code: stale },
      auth: sessionAuth(server),
    });
    assert.equal(res.status, 401, await responseText(res));
    const body = await json(res);
    assert.equal(body.recoveryCodes, undefined, 'no codes on failure');
    assert.equal(
      (readRows(server.dbPath, 'SELECT enabled_at FROM user_mfa')[0] as { enabled_at: unknown })
        .enabled_at,
      null,
      'must stay disabled'
    );
  });

  it('enable with a valid code turns MFA on and returns exactly 10 single-use codes once', async () => {
    const res = await call(server, '/api/auth/mfa/enable', {
      body: { code: totp(secret, Date.now()) },
      auth: sessionAuth(server),
    });
    assert.equal(res.status, 200, await responseText(res));
    const body = await json(res);
    const codes = body.recoveryCodes as string[];
    assert.equal(codes.length, 10, 'ten recovery codes');
    for (const code of codes) {
      assert.match(code, /^[A-Z2-7]{5}-[A-Z2-7]{5}$/, `XXXXX-XXXXX shape: ${code}`);
    }
    assert.equal(new Set(codes).size, 10, 'codes must be unique');

    assert.equal(
      typeof readRows(server.dbPath, 'SELECT enabled_at FROM user_mfa')[0].enabled_at,
      'number',
      'enabled_at must be stamped'
    );

    const stored = readRows(server.dbPath, 'SELECT * FROM mfa_recovery_codes');
    assert.equal(stored.length, 10, 'all ten at rest');
    const raw = JSON.stringify(stored);
    assert.equal(raw.includes(codes[0]), false, 'a raw recovery code must never be stored');
    for (const row of stored) {
      assert.equal(String(row.code_hash).length, 64, 'sha256 hex digest');
      assert.equal(row.used_at, null);
    }
  });

  it('sign-in with MFA enabled stops before the session: challenge only, no cookie, no envelopes', async () => {
    const res = await call(server, '/api/auth/signin', {
      body: { email: OWNER, password: PASSWORD },
    });
    assert.equal(res.status, 200, await responseText(res));
    const raw = await responseText(res);
    const body = JSON.parse(raw) as Record<string, unknown>;

    assert.equal(body.mfaRequired, true);
    assert.equal(typeof body.challengeToken, 'string');
    assert.ok((body.challengeToken as string).length >= 32);
    assert.equal(body.authenticated, undefined, 'no session granted');
    assert.equal(body.user, undefined, 'no envelopes returned');
    assert.equal(raw.includes('vaultEnvelope'), false, 'no vault envelope in the body');
    assert.equal(raw.includes('accountEnvelope'), false, 'no account envelope in the body');
    assert.equal(
      res.headers.getSetCookie().filter((c) => c.startsWith('gl_session=')).length,
      0,
      'must not set a session cookie'
    );

    challengeToken = String(body.challengeToken);
    const rows = readRows(server.dbPath, 'SELECT * FROM mfa_challenges');
    assert.equal(rows.length, 1, 'challenge persisted');
    assert.equal(rows[0].used_at, null);
    assert.ok(Number(rows[0].expires_at) > Date.now());
    assert.ok(Number(rows[0].expires_at) <= Date.now() + 5 * 60_000, 'expires within 5 minutes');
    assert.equal(
      raw.includes(String(rows[0].token_hash)),
      false,
      'challenge token stored hashed only'
    );
  });

  it('rejects a wrong code without consuming the challenge', async () => {
    const stale = totp(secret, Date.now() + 60 * 60_000);
    const res = await call(server, '/api/auth/mfa/challenge', {
      body: { challengeToken, code: stale },
    });
    assert.equal(res.status, 401, await responseText(res));
    assert.equal(
      readRows(server.dbPath, 'SELECT used_at FROM mfa_challenges')[0].used_at,
      null,
      'a wrong code must leave the challenge retryable'
    );
  });

  it('a correct code consumes the challenge, issues the session and the envelopes', async () => {
    const res = await call(server, '/api/auth/mfa/challenge', {
      body: { challengeToken, code: totp(secret, Date.now()) },
    });
    assert.equal(res.status, 200, await responseText(res));
    const body = await json(res);
    assert.equal(body.authenticated, true);
    const user = body.user as Record<string, unknown>;
    assert.equal(user.email, OWNER);
    assert.equal(typeof user.vaultEnvelope, 'string', 'envelopes only after the second factor');
    assert.equal(typeof user.accountEnvelope, 'string');

    useSession(server, res.headers.getSetCookie(), String(body.csrfToken));
    assert.equal(
      readRows(server.dbPath, 'SELECT used_at FROM mfa_challenges')[0].used_at !== null,
      true,
      'challenge must be single-use'
    );

    const me = await json(await call(server, '/api/auth/session', { auth: sessionAuth(server) }));
    assert.equal((me.user as Record<string, unknown>).email, OWNER);
  });

  it('replaying the consumed challenge token fails', async () => {
    const res = await call(server, '/api/auth/mfa/challenge', {
      body: { challengeToken, code: totp(secret, Date.now()) },
    });
    assert.ok(res.status >= 400 && res.status < 500, `replay must fail, got ${res.status}`);
    const body = await json(res);
    assert.equal(body.authenticated, undefined);
    assert.equal(body.user, undefined);
  });

  it('a recovery code works exactly once, then is refused', async () => {
    await signup(server, RECOVERY_USER); // signup switches server.session to the new account
    const setup = await json(
      await call(server, '/api/auth/mfa/setup', {
        method: 'POST',
        body: {},
        auth: sessionAuth(server),
      })
    );
    const recoverySecret = String(setup.secret);
    const enable = await json(
      await call(server, '/api/auth/mfa/enable', {
        body: { code: totp(recoverySecret, Date.now()) },
        auth: sessionAuth(server),
      })
    );
    const codes = enable.recoveryCodes as string[];
    assert.equal(codes.length, 10);

    const first = await signin(server, RECOVERY_USER);
    assert.equal(first.body.mfaRequired, true);
    const used = await call(server, '/api/auth/mfa/challenge', {
      body: { challengeToken: String(first.body.challengeToken), recoveryCode: codes[0] },
    });
    assert.equal(used.status, 200, await responseText(used));
    const usedBody = await json(used);
    assert.equal(usedBody.authenticated, true);
    assert.equal(typeof (usedBody.user as Record<string, unknown>).vaultEnvelope, 'string');

    // Scope to this account: the suite's owner still has her own untouched code set.
    const rows = readRows(
      server.dbPath,
      `SELECT used_at FROM mfa_recovery_codes
       WHERE user_id = (SELECT id FROM users WHERE email = '${RECOVERY_USER}')
       ORDER BY created_at, rowid`
    );
    assert.equal(rows.length, 10, 'exactly this user has 10 codes');
    assert.notEqual(rows[0].used_at, null, 'first code marked used');
    assert.equal(rows[1].used_at, null, 'the rest untouched');

    // Same code again, on a brand-new challenge: must be refused.
    const second = await signin(server, RECOVERY_USER);
    const retry = await call(server, '/api/auth/mfa/challenge', {
      body: { challengeToken: String(second.body.challengeToken), recoveryCode: codes[0] },
    });
    assert.ok(retry.status >= 400 && retry.status < 500, `got ${retry.status}`);
    assert.equal((await json(retry)).authenticated, undefined);

    server.session = ownerSession; // subsequent tests act as the original owner again
  });

  it('disable with the password turns MFA off and restores the old path', async () => {
    server.session = ownerSession;
    const res = await call(server, '/api/auth/mfa/disable', {
      body: { password: PASSWORD },
      auth: sessionAuth(server),
    });
    assert.equal(res.status, 200, await responseText(res));
    // Scope to the owner: the recovery user from the previous test keeps her own MFA.
    const ownerRows = (email: string) =>
      `WHERE user_id = (SELECT id FROM users WHERE email = '${email}')`;
    assert.equal(
      readRows(server.dbPath, `SELECT * FROM user_mfa ${ownerRows(OWNER)}`).length,
      0
    );
    assert.equal(
      readRows(server.dbPath, `SELECT * FROM mfa_recovery_codes ${ownerRows(OWNER)}`).length,
      0
    );

    const sign = await signin(server, OWNER);
    assert.equal(sign.status, 200);
    assert.equal(sign.body.mfaRequired, undefined, 'password-only path restored');
    assert.equal(sign.body.authenticated, true);
    assert.ok(sign.setCookie.some((c) => c.startsWith('gl_session=')));
  });
});

// =============================================================================================

describe('MFA challenge brute-force', () => {
  let server: TestServer;
  let token = '';

  before(async () => {
    server = await spawnServer('rate', 1);
    const email = `rate-${process.pid}@fuzz.test`;
    await signup(server, email);
    const setup = await json(
      await call(server, '/api/auth/mfa/setup', { method: 'POST', body: {}, auth: sessionAuth(server) })
    );
    const enable = await json(
      await call(server, '/api/auth/mfa/enable', {
        body: { code: totp(String(setup.secret), Date.now()) },
        auth: sessionAuth(server),
      })
    );
    assert.equal((enable.recoveryCodes as string[]).length, 10);
    const sign = await signin(server, email);
    token = String(sign.body.challengeToken);
    await refreshSeed(server);
  });
  after(() => stopServer(server));

  it('returns 429 on the 11th attempt inside the window (max 10 / 15 min)', async () => {
    const stale = totp('GEZDGNBVGY3TQOJQGEZDGNBVGY3TQOJQ', Date.now() + 60 * 60_000);
    let throttled = 0;
    let plainRejections = 0;
    let accepted = 0;

    for (let attempt = 1; attempt <= 11; attempt += 1) {
      const res = await call(server, '/api/auth/mfa/challenge', {
        body: { challengeToken: token, code: stale },
      });
      if (res.status === 429) throttled += 1;
      else if (res.status >= 400 && res.status < 500) plainRejections += 1;
      else accepted += 1;
    }

    assert.equal(accepted, 0, 'no wrong code may ever authenticate');
    assert.equal(throttled, 1, `exactly the 11th attempt must be throttled, got ${throttled}`);
    assert.equal(plainRejections, 10, `the first 10 attempts get 401, got ${plainRejections}`);
  });
});

// =============================================================================================

describe('session management', () => {
  let server: TestServer;
  let ownerEmail = '';
  let ownerSession: Auth;
  let otherSessionId = '';
  let intruder: Auth;

  before(async () => {
    server = await spawnServer('sessions', 2);
    ownerEmail = `owner-${process.pid}@fuzz.test`;
    await signup(server, ownerEmail);
    const first = await signin(server, ownerEmail);
    const firstSession = first.setCookie.find((c) => c.startsWith('gl_session='))!.split(';')[0];
    // Derive the session id from the cookie's token hash: created_at ties would make
    // list-order discovery return a *different* non-current session than firstSession.
    const firstHash = crypto
      .createHash('sha256')
      .update(firstSession.slice('gl_session='.length))
      .digest('hex');
    otherSessionId = readRows(
      server.dbPath,
      `SELECT id FROM sessions WHERE token_hash = '${firstHash}'`
    )[0].id as string;

    const second = await signin(server, ownerEmail);
    useSession(server, second.setCookie, String(second.body.csrfToken));
    ownerSession = sessionAuth(server);
    await refreshSeed(server);

    // the second signin is "current"; firstSession is the one we will revoke
    (server as TestServer & { firstSession?: string }).firstSession = firstSession;
  });
  after(() => stopServer(server));

  it('lists sessions without leaking token_hash or csrf_token, and flags the current one', async () => {
    const body = await json(await call(server, '/api/auth/sessions', { auth: sessionAuth(server) }));
    const sessions = body.sessions as Array<Record<string, unknown>>;
    assert.ok(sessions.length >= 2, `expected >= 2 sessions, got ${sessions.length}`);

    assert.deepEqual(Object.keys(sessions[0]).sort(), [
      'created_at',
      'current',
      'expires_at',
      'id',
      'ip',
      'last_seen_at',
      'user_agent',
    ]);
    const blob = JSON.stringify(sessions);
    assert.equal(blob.includes('token_hash'), false);
    assert.equal(blob.includes('csrf_token'), false);
    assert.equal(sessions.filter((s) => s.current === true).length, 1, 'exactly one current');

    // otherSessionId was derived from the first signin's cookie in before()
    assert.ok(otherSessionId, 'need a second session to revoke');
    assert.equal(
      sessions.some((s) => s.id === otherSessionId && s.current === false),
      true,
      'the stale session is listed and flagged non-current'
    );
    assert.equal(
      readRows(server.dbPath, 'SELECT id FROM sessions').some((r) => r.id === otherSessionId),
      true
    );
  });

  it('refuses to revoke a session belonging to another user (404, not 200)', async () => {
    const intruderEmail = `intruder-${process.pid}@fuzz.test`;
    await signup(server, intruderEmail);
    const sign = await signin(server, intruderEmail);
    intruder = {
      cookie: sign.setCookie.find((c) => c.startsWith('gl_session='))!.split(';')[0],
      csrf: String(sign.body.csrfToken),
    };

    const res = await call(server, `/api/auth/sessions/${otherSessionId}`, {
      method: 'DELETE',
      auth: intruder,
    });
    assert.equal(res.status, 404, `foreign revoke must 404, got ${res.status}`);

    // The victim's session must still work.
    const rows = readRows(server.dbPath, 'SELECT id FROM sessions');
    assert.equal(rows.some((r) => r.id === otherSessionId), true, 'foreign session untouched');
  });

  it('revoking a session kills that cookie immediately and logs the event', async () => {
    server.session = ownerSession; // the previous test signed in as the intruder
    const staleCookie = (server as TestServer & { firstSession?: string }).firstSession!;

    const res = await call(server, `/api/auth/sessions/${otherSessionId}`, {
      method: 'DELETE',
      auth: sessionAuth(server),
    });
    assert.equal(res.status, 200, await responseText(res));

    // Probe a requireAuth route: GET /api/auth/session is a bootstrap endpoint that answers
    // 200 {authenticated:false} even for a dead cookie, which would mask a live session.
    const replay = await fetch(`${server.base}/api/auth/sessions`, {
      headers: { origin: server.base, cookie: staleCookie },
    });
    assert.equal(replay.status, 401, 'revoked cookie must be rejected immediately');

    const still = await call(server, '/api/auth/sessions', { auth: sessionAuth(server) });
    assert.equal(still.status, 200, 'current session survives');
    const after = await json(still);
    assert.equal(
      (after.sessions as Array<{ id: string }>).some((s) => s.id === otherSessionId),
      false,
      'revoked session disappears from the list'
    );
    assert.ok(
      readRows(
        server.dbPath,
        "SELECT id FROM security_events WHERE event_type = 'session_revoked'"
      ).length >= 1,
      'revocation must be logged as a security event'
    );
  });

  it('"sign out other devices" revokes the rest and keeps the current cookie', async () => {
    server.session = ownerSession;
    const third = await signin(server, ownerEmail);
    const fourth = await signin(server, ownerEmail);
    useSession(server, fourth.setCookie, String(fourth.body.csrfToken));
    void third;

    const res = await call(server, '/api/auth/sessions', {
      method: 'DELETE',
      auth: sessionAuth(server),
    });
    assert.equal(res.status, 200, await responseText(res));
    const body = await json(res);
    assert.ok(Number(body.revoked) >= 1, `expected a revoked count: ${JSON.stringify(body)}`);

    const survivors = await json(
      await call(server, '/api/auth/sessions', { auth: sessionAuth(server) })
    );
    const list = survivors.sessions as Array<Record<string, unknown>>;
    assert.equal(list.length, 1, `only the current session remains, got ${list.length}`);
    assert.equal(list[0].current, true);

    const dead = await fetch(`${server.base}/api/auth/sessions`, {
      headers: {
        origin: server.base,
        cookie: (server as TestServer & { firstSession?: string }).firstSession!,
      },
    });
    assert.equal(dead.status, 401, 'the other device is signed out');
  });
});

// =============================================================================================

describe('MFA encryption key policy (P0-2)', () => {
  it('production startup refuses to run without MFA_ENCRYPTION_KEY', async () => {
    const port = PORT_BASE + 3;
    const dataDir = path.join('/tmp/opencode', `gl-mfa-nokey-${process.pid}`);
    fs.mkdirSync(dataDir, { recursive: true, mode: 0o700 });
    const child = spawn(path.join(projectRoot, 'node_modules/.bin/tsx'), ['server.ts'], {
      cwd: projectRoot,
      env: {
        ...process.env,
        NODE_ENV: 'production',
        PORT: String(port),
        APP_URL: `http://localhost:${port}`,
        DB_PATH: path.join(dataDir, 'test.db'),
        MAIL_OUTBOX_PATH: path.join(dataDir, 'outbox.ndjson'),
        MFA_ENCRYPTION_KEY: '', // the production forbid under test
      },
      stdio: ['ignore', 'pipe', 'pipe'],
    });
    let log = '';
    child.stdout?.on('data', (c: Buffer) => (log += c.toString()));
    child.stderr?.on('data', (c: Buffer) => (log += c.toString()));

    // Race the exit against a health probe so the red state (server boots
    // anyway) fails by assertion instead of hanging.
    let healthy = false;
    const start = Date.now();
    while (Date.now() - start < 15_000 && child.exitCode === null && !healthy) {
      try {
        healthy = (await fetch(`http://localhost:${port}/api/health`)).ok;
      } catch {
        /* not up yet */
      }
      if (!healthy) await new Promise((r) => setTimeout(r, 250));
    }

    if (healthy) {
      // SIGTERM, like every other teardown here: tsx forwards it to the real
      // server process. SIGKILL would orphan that grandchild, whose open
      // stdout pipe keeps the test runner's event loop alive forever.
      child.kill('SIGTERM');
      await Promise.race([
        new Promise((r) => child.on('exit', r)),
        new Promise((r) => setTimeout(r, 5_000)),
      ]);
      fs.rmSync(dataDir, { recursive: true, force: true });
      assert.fail(
        'production server started without MFA_ENCRYPTION_KEY — it must refuse to boot'
      );
    }

    const exited =
      child.exitCode !== null ||
      child.signalCode !== null ||
      (await Promise.race([
        new Promise<boolean>((r) => child.on('exit', () => r(true))),
        new Promise<boolean>((r) => setTimeout(() => r(false), 5_000)),
      ]));
    child.kill('SIGTERM'); // no-op if already exited
    fs.rmSync(dataDir, { recursive: true, force: true });

    assert.ok(exited, `server must exit without the key, not hang (log: ${log})`);
    assert.notEqual(child.exitCode, 0, 'exit code must be non-zero');
    assert.match(log, /MFA_ENCRYPTION_KEY/, 'the startup error must name the missing variable');
  });
});
