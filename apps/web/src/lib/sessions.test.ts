import { describe, it, expect, beforeEach, afterEach, afterAll, vi } from 'vitest';
import fs from 'node:fs';

// vault-instance snapshots GHOSTLEDGER_VAULT_PATH at import time; pin it to a
// temp dir before scan.ts/optout.ts pull it in, so a *red* run of these tests
// (which reaches getVault before the guard exists) never creates anything
// under ~/.ghostledger — AGENTS.md requires that directory stays empty.
const { vaultDir } = vi.hoisted(() => {
  const vaultDir = `${process.env.TMPDIR ?? '/tmp'}/ghostledger-sessions-${process.pid}`;
  process.env.GHOSTLEDGER_VAULT_PATH = vaultDir;
  return { vaultDir };
});

import {
  createSession,
  getSession,
  resetSessions,
  pauseForSession,
  hasActiveSession,
  pruneSessions,
} from './sessions';
import { startBrokerScan } from '../actions/scan';
import { getSessionStatus } from '../actions/optout';

const PAUSE_CTX = {
  brokerId: 'whitepages',
  stepIndex: 2,
  reason: 'captcha' as const,
  instruction: 'Solve the CAPTCHA',
  screenshotBefore: '/tmp/shot.png',
};

describe('per-broker concurrent-scan guard (P2-8)', () => {
  beforeEach(() => resetSessions());
  afterEach(() => resetSessions());

  it('refuses a second scan while one is already running for the broker', async () => {
    createSession('whitepages', 'scan');
    const res = await startBrokerScan('whitepages');
    expect(res.sessionId).toBe('');
    expect(res.error).toBe('Scan already running');
  });

  it('treats a paused session as active too — it still owns a browser', async () => {
    const session = createSession('whitepages', 'scan');
    void pauseForSession(session)(PAUSE_CTX);
    const res = await startBrokerScan('whitepages');
    expect(res.error).toBe('Scan already running');
  });

  it('lets a new scan through once the previous session is terminal', async () => {
    const prior = createSession('whitepages', 'scan');
    prior.status = 'completed';
    const res = await startBrokerScan('whitepages');
    expect(res.error).not.toBe('Scan already running');
  });

  it('does not block a different broker', async () => {
    createSession('whitepages', 'scan');
    expect(hasActiveSession('spokeo')).toBe(false);
    const res = await startBrokerScan('spokeo');
    expect(res.error).not.toBe('Scan already running');
  });

  it('reports no active session when the map is empty', () => {
    expect(hasActiveSession('whitepages')).toBe(false);
  });
});

describe('session TTL pruning (P2-15)', () => {
  beforeEach(() => resetSessions());
  afterEach(() => {
    resetSessions();
    vi.useRealTimers();
  });

  it('keeps a terminal session long enough for the 600 ms poll to read it', () => {
    const session = createSession('whitepages', 'scan');
    session.status = 'completed';
    pruneSessions(Date.now() + 5 * 60_000);
    expect(getSession(session.id)).toBeDefined();
  });

  it('reaps a terminal session once its TTL passes', () => {
    const session = createSession('whitepages', 'scan');
    session.status = 'error';
    pruneSessions(Date.now() + 31 * 60_000);
    expect(getSession(session.id)).toBeUndefined();
  });

  it('counts the paused window from the pause, not from creation', () => {
    vi.useFakeTimers({ toFake: ['Date'] });
    const t0 = Date.now();
    const session = createSession('whitepages', 'scan');
    // Six minutes pass before the human pause — creation-based TTL would
    // reap it here even though the pause window has just started.
    vi.setSystemTime(t0 + 6 * 60_000);
    void pauseForSession(session)(PAUSE_CTX);
    pruneSessions();
    expect(getSession(session.id)).toBeDefined();

    // Six minutes with no human action: reaped, matching the runner's own
    // pause deadline (T2).
    vi.setSystemTime(t0 + 12 * 60_000);
    pruneSessions();
    expect(getSession(session.id)).toBeUndefined();
  });

  it('never reaps a running session — in-flight polls must keep resolving', () => {
    const session = createSession('whitepages', 'scan');
    pruneSessions(Date.now() + 60 * 60_000);
    expect(getSession(session.id)).toBeDefined();
    expect(session.status).toBe('running');
  });

  it('getSessionStatus prunes expired sessions and still serves fresh ones', async () => {
    vi.useFakeTimers({ toFake: ['Date'] });
    const t0 = Date.now();
    const session = createSession('whitepages', 'scan');
    session.status = 'completed';
    session.resultState = 'found';

    vi.setSystemTime(t0 + 60_000);
    const fresh = await getSessionStatus(session.id);
    expect(fresh.status).toBe('completed');
    expect(fresh.state).toBe('found');

    vi.setSystemTime(t0 + 40 * 60_000);
    const expired = await getSessionStatus(session.id);
    expect(expired.status).toBe('error');
    expect(expired.error).toBe('Session not found');
  });
});

// Module scope, so the temp vault dir goes even if a test throws before the
// describe-level hooks run.
afterAll(() => {
  if (fs.existsSync(vaultDir)) fs.rmSync(vaultDir, { recursive: true, force: true });
});
