import assert from 'node:assert/strict';
import { afterEach, beforeEach, describe, it } from 'node:test';
import {
  PBKDF2_ITERATIONS,
  encryptVaultJson,
  generateRecoveryKey,
  importVaultKey,
  randomBytes,
  unwrapMasterKey,
  wrapMasterKey,
} from './crypto';
import {
  changeLocalPassword,
  createLocalAccount,
  passwordWrapIterations,
  recoveryWrapIterations,
  rotateRecoveryKey,
  signInLocalAccount,
  type UnlockedSession,
} from './account-vault';
import { setCsrfToken } from './api-client';
import { createDefaultExposureState } from './exposure';
import type { AccountRecord, ServerUserPayload, VaultData } from '../types/ghostledger';

const PASSWORD = 'correct-horse-battery';
const LEGACY_ITERATIONS = 210_000;

interface CapturedCall {
  url: string;
  method: string;
  body: Record<string, unknown> | null;
}

let calls: CapturedCall[];
let signinUser: ServerUserPayload | null;
const realFetch = globalThis.fetch;

function jsonResponse(status: number, data: unknown): Response {
  return new Response(JSON.stringify(data), {
    status,
    headers: { 'content-type': 'application/json' },
  });
}

function capturedBody(route: string, method = 'POST'): Record<string, unknown> {
  const call = calls.find((c) => c.url.includes(route) && c.method === method);
  assert.ok(call, `expected a ${method} ${route} request`);
  assert.ok(call.body, 'expected a JSON body');
  return call.body;
}

function capturedEnvelope(route: string, method = 'POST'): Record<string, unknown> {
  return JSON.parse(String(capturedBody(route, method).accountEnvelope)) as Record<
    string,
    unknown
  >;
}

async function buildLegacyAccount(recoveryKey: string, masterKeyBytes: Uint8Array) {
  const [pwWrap, recWrap] = await Promise.all([
    wrapMasterKey(masterKeyBytes, PASSWORD, LEGACY_ITERATIONS),
    wrapMasterKey(masterKeyBytes, recoveryKey, LEGACY_ITERATIONS),
  ]);
  const account: AccountRecord = {
    schema_version: 5,
    email: 'legacy@example.test',
    created_at: Date.now(),
    password_salt_b64: pwWrap.saltB64,
    password_wrapped_master_b64: pwWrap.wrappedB64,
    password_wrap_iv_b64: pwWrap.ivB64,
    recovery_salt_b64: recWrap.saltB64,
    recovery_wrapped_master_b64: recWrap.wrappedB64,
    recovery_wrap_iv_b64: recWrap.ivB64,
    recovery_key_rotated_at: Date.now(),
    // Pre-migration envelope shape: one shared counter, no per-wrap fields.
    iterations: LEGACY_ITERATIONS,
  };
  return account;
}

async function buildLegacySession(): Promise<{
  session: UnlockedSession;
  recoveryKey: string;
  vaultEnvelope: string;
}> {
  const masterKeyBytes = randomBytes(32);
  const recoveryKey = generateRecoveryKey();
  const account = await buildLegacyAccount(recoveryKey, masterKeyBytes);
  const vaultKey = await importVaultKey(masterKeyBytes);
  const vault: VaultData = {
    schema_version: 5,
    created_at: Date.now(),
    profile: null,
    records: {},
    audit_log: [],
    exposure: createDefaultExposureState(),
  };
  const encrypted = await encryptVaultJson(vaultKey, vault);
  const vaultEnvelope = JSON.stringify({
    schema_version: 5,
    iv_b64: encrypted.ivB64,
    ciphertext_b64: encrypted.ciphertextB64,
  });
  return {
    session: { email: account.email, vaultKey, masterKeyBytes, vault, account },
    recoveryKey,
    vaultEnvelope,
  };
}

beforeEach(() => {
  calls = [];
  signinUser = null;
  setCsrfToken('test-csrf-token');
  globalThis.fetch = (async (input: unknown, init: RequestInit = {}) => {
    const url =
      typeof input === 'string'
        ? input
        : input instanceof URL
          ? input.toString()
          : (input as { url: string }).url;
    const method = (init.method || 'GET').toUpperCase();
    const body = init.body ? (JSON.parse(String(init.body)) as Record<string, unknown>) : null;
    calls.push({ url, method, body });

    if (url.includes('/api/auth/signin')) {
      assert.ok(signinUser, 'test must set signinUser before a sign-in call');
      return jsonResponse(200, {
        authenticated: true,
        csrfToken: 'test-csrf-token',
        user: signinUser,
      });
    }
    if (url.includes('/api/vault')) {
      return jsonResponse(200, { ok: true, csrfToken: 'test-csrf-token' });
    }
    if (url.includes('/api/auth/signup')) {
      const submitted = body || {};
      return jsonResponse(201, {
        authenticated: true,
        csrfToken: 'test-csrf-token',
        user: {
          id: 'u1',
          email: String(submitted.email),
          accountEnvelope: String(submitted.accountEnvelope),
          vaultEnvelope: String(submitted.vaultEnvelope),
        },
      });
    }
    if (url.includes('/api/auth/change-password')) {
      return jsonResponse(200, { ok: true, csrfToken: 'test-csrf-token' });
    }
    if (url.includes('/api/auth/rotate-recovery')) {
      return jsonResponse(200, { ok: true });
    }
    if (url.includes('/api/auth/session')) {
      return jsonResponse(200, { authenticated: false, csrfToken: 'test-csrf-token' });
    }
    return jsonResponse(404, { error: `unstubbed ${method} ${url}` });
  }) as typeof fetch;
});

afterEach(() => {
  globalThis.fetch = realFetch;
});

describe('PBKDF2 iteration policy', () => {
  it('targets at least 600,000 iterations for every new wrap', () => {
    assert.ok(
      PBKDF2_ITERATIONS >= 600_000,
      `PBKDF2_ITERATIONS must be >= 600000, got ${PBKDF2_ITERATIONS}`
    );
  });

  it('reads per-wrap iteration counts with a legacy fallback', () => {
    const legacy = { iterations: LEGACY_ITERATIONS } as AccountRecord;
    assert.equal(passwordWrapIterations(legacy), LEGACY_ITERATIONS);
    assert.equal(recoveryWrapIterations(legacy), LEGACY_ITERATIONS);

    const migrated = {
      iterations: 600_000,
      password_iterations: 600_000,
      recovery_iterations: LEGACY_ITERATIONS,
    } as unknown as AccountRecord;
    assert.equal(passwordWrapIterations(migrated), 600_000);
    assert.equal(recoveryWrapIterations(migrated), LEGACY_ITERATIONS);
  });
});

describe('credential changes on a legacy (shared-iteration) account', () => {
  it('password change upgrades only the password wrap and keeps recovery working', async () => {
    const { session, recoveryKey } = await buildLegacySession();
    const next = await changeLocalPassword(session, PASSWORD, 'brand-new-password-1');

    const persisted = capturedEnvelope('/api/auth/change-password');
    assert.equal(persisted.password_iterations, PBKDF2_ITERATIONS, 'password wrap must upgrade');
    assert.equal(
      persisted.recovery_iterations,
      LEGACY_ITERATIONS,
      'recovery wrap count must be frozen explicitly, not reinterpreted'
    );

    // Behavioral proof: the ORIGINAL recovery key still unwraps the recovery wrap.
    const unwrapped = await unwrapMasterKey(
      String(persisted.recovery_wrapped_master_b64),
      String(persisted.recovery_wrap_iv_b64),
      String(persisted.recovery_salt_b64),
      recoveryKey,
      recoveryWrapIterations(persisted as unknown as AccountRecord)
    );
    assert.deepEqual(unwrapped, session.masterKeyBytes, 'recovery key must still open the vault');

    // And the NEW password unwraps at the upgraded count.
    const unwrappedPw = await unwrapMasterKey(
      String(persisted.password_wrapped_master_b64),
      String(persisted.password_wrap_iv_b64),
      String(persisted.password_salt_b64),
      'brand-new-password-1',
      PBKDF2_ITERATIONS
    );
    assert.deepEqual(unwrappedPw, session.masterKeyBytes);
    assert.equal(next.account.password_iterations, PBKDF2_ITERATIONS);
  });

  it('recovery rotation keeps the password wrap open at its original count', async () => {
    const { session } = await buildLegacySession();
    const { recoveryKey: newKey } = await rotateRecoveryKey(session, PASSWORD);

    const persisted = capturedEnvelope('/api/auth/rotate-recovery');
    assert.equal(persisted.recovery_iterations, PBKDF2_ITERATIONS, 'new recovery wrap upgrades');
    assert.equal(
      persisted.password_iterations,
      LEGACY_ITERATIONS,
      'password wrap keeps its original count'
    );

    const unwrappedPw = await unwrapMasterKey(
      String(persisted.password_wrapped_master_b64),
      String(persisted.password_wrap_iv_b64),
      String(persisted.password_salt_b64),
      PASSWORD,
      passwordWrapIterations(persisted as unknown as AccountRecord)
    );
    assert.deepEqual(unwrappedPw, session.masterKeyBytes, 'password login must keep working');

    const unwrappedRec = await unwrapMasterKey(
      String(persisted.recovery_wrapped_master_b64),
      String(persisted.recovery_wrap_iv_b64),
      String(persisted.recovery_salt_b64),
      newKey,
      PBKDF2_ITERATIONS
    );
    assert.deepEqual(unwrappedRec, session.masterKeyBytes, 'rotated key must open the vault');
  });
});

describe('new account creation', () => {
  it('wraps both credentials at the target iteration count', async () => {
    const { session, recoveryKey } = await createLocalAccount({
      email: 'new@example.test',
      password: PASSWORD,
    });

    const persisted = capturedEnvelope('/api/auth/signup');
    assert.equal(persisted.password_iterations, PBKDF2_ITERATIONS);
    assert.equal(persisted.recovery_iterations, PBKDF2_ITERATIONS);
    assert.equal(persisted.iterations, PBKDF2_ITERATIONS);

    // Behavioral: both wraps open with their own secrets at their own counts.
    const unwrappedPw = await unwrapMasterKey(
      String(persisted.password_wrapped_master_b64),
      String(persisted.password_wrap_iv_b64),
      String(persisted.password_salt_b64),
      PASSWORD,
      PBKDF2_ITERATIONS
    );
    assert.deepEqual(unwrappedPw, session.masterKeyBytes);

    const unwrappedRec = await unwrapMasterKey(
      String(persisted.recovery_wrapped_master_b64),
      String(persisted.recovery_wrap_iv_b64),
      String(persisted.recovery_salt_b64),
      recoveryKey,
      PBKDF2_ITERATIONS
    );
    assert.deepEqual(unwrappedRec, session.masterKeyBytes);
  });
});

describe('opportunistic upgrade on sign-in (legacy → 600k)', () => {
  it('persists an upgraded password wrap once, keeping the recovery wrap intact', async () => {
    const { session, recoveryKey, vaultEnvelope } = await buildLegacySession();
    signinUser = {
      id: 'u1',
      email: session.email,
      accountEnvelope: JSON.stringify(session.account),
      vaultEnvelope,
    };

    const unlocked = await signInLocalAccount({ email: session.email, password: PASSWORD });
    assert.deepEqual(
      unlocked.masterKeyBytes,
      session.masterKeyBytes,
      'sign-in must unlock the same master key'
    );

    const puts = calls.filter((c) => c.url.includes('/api/vault') && c.method === 'PUT');
    assert.equal(puts.length, 1, `expected exactly one upgrade PUT, got ${puts.length}`);

    const upgraded = JSON.parse(String(puts[0].body!.accountEnvelope)) as Record<string, unknown>;
    assert.equal(upgraded.password_iterations, PBKDF2_ITERATIONS, 'password wrap must upgrade');
    assert.equal(upgraded.recovery_iterations, LEGACY_ITERATIONS, 'recovery wrap stays as-is');
    assert.equal(unlocked.account.password_iterations, PBKDF2_ITERATIONS);

    // The upgraded password wrap opens with the same password at the new count.
    const unwrappedPw = await unwrapMasterKey(
      String(upgraded.password_wrapped_master_b64),
      String(upgraded.password_wrap_iv_b64),
      String(upgraded.password_salt_b64),
      PASSWORD,
      PBKDF2_ITERATIONS
    );
    assert.deepEqual(unwrappedPw, session.masterKeyBytes);

    // The untouched recovery wrap still opens with the original recovery key at 210k.
    const unwrappedRec = await unwrapMasterKey(
      String(upgraded.recovery_wrapped_master_b64),
      String(upgraded.recovery_wrap_iv_b64),
      String(upgraded.recovery_salt_b64),
      recoveryKey,
      recoveryWrapIterations(upgraded as unknown as AccountRecord)
    );
    assert.deepEqual(unwrappedRec, session.masterKeyBytes, 'recovery key must survive upgrade');
  });

  it('does not call the server again once the account is already upgraded', async () => {
    const { session, vaultEnvelope } = await buildLegacySession();
    // Genuinely upgraded state: password wrap re-derived at the target count, recovery untouched.
    const pwWrap = await wrapMasterKey(session.masterKeyBytes, PASSWORD, PBKDF2_ITERATIONS);
    const alreadyUpgraded: AccountRecord = {
      ...session.account,
      password_salt_b64: pwWrap.saltB64,
      password_wrapped_master_b64: pwWrap.wrappedB64,
      password_wrap_iv_b64: pwWrap.ivB64,
      iterations: PBKDF2_ITERATIONS,
      password_iterations: PBKDF2_ITERATIONS,
      recovery_iterations: LEGACY_ITERATIONS,
    };
    signinUser = {
      id: 'u1',
      email: session.email,
      accountEnvelope: JSON.stringify(alreadyUpgraded),
      vaultEnvelope,
    };

    await signInLocalAccount({ email: session.email, password: PASSWORD });
    const puts = calls.filter((c) => c.url.includes('/api/vault') && c.method === 'PUT');
    assert.equal(puts.length, 0, 'already-upgraded accounts must not be rewritten');
  });

  it('never blocks sign-in when the upgrade write fails', async () => {
    const { session, vaultEnvelope } = await buildLegacySession();
    signinUser = {
      id: 'u1',
      email: session.email,
      accountEnvelope: JSON.stringify(session.account),
      vaultEnvelope,
    };
    const workingFetch = globalThis.fetch;
    globalThis.fetch = (async (input: unknown, init: RequestInit = {}) => {
      const url = String(input);
      if (url.includes('/api/vault')) {
        throw new Error('network down during upgrade');
      }
      return workingFetch(input as RequestInfo, init);
    }) as typeof fetch;

    try {
      const unlocked = await signInLocalAccount({ email: session.email, password: PASSWORD });
      assert.deepEqual(unlocked.masterKeyBytes, session.masterKeyBytes);
    } finally {
      globalThis.fetch = workingFetch;
    }
  });
});
