import type { PauseContext, PauseResult } from '@ghostledger/runner';

/**
 * In-memory runner session store shared by scan and opt-out flows.
 * Lives in lib (not a 'use server' file) so both action modules share one map.
 * Sessions are localhost-only; nothing here is persisted or logged.
 */

export type SessionKind = 'scan' | 'opt_out';
export type SessionStatus = 'running' | 'paused' | 'completed' | 'aborted' | 'error';

export interface RunnerSession {
  id: string;
  brokerId: string;
  kind: SessionKind;
  status: SessionStatus;
  currentStepIndex: number;
  pauseContext: PauseContext | null;
  error?: string;
  /** Final vault state recorded on completion (scan: classified state). */
  resultState?: string;
  resolver: ((result: PauseResult) => void) | null;
  /** Creation time — the backstop clock for TTL pruning. */
  startedAt: number;
  /** Set when a pause begins; the paused TTL counts from here (P2-15). */
  pausedAt?: number;
  /** Set on the first sweep after settling; the terminal TTL counts from here
   *  so the 600 ms poll always gets one read of the final state (P2-15). */
  settledAt?: number;
}

/**
 * The Map lives on globalThis for the same reason as the vault singleton:
 * Next bundles each server-action module separately, so a module-level Map
 * in this file would give scan.ts and optout.ts two different stores — a
 * session created by startBrokerScan would be "not found" when
 * getSessionStatus polls it. globalThis is shared within the process.
 */
interface SessionsGlobal {
  __ghostledgerSessions?: Map<string, RunnerSession>;
}
const gv = globalThis as SessionsGlobal;
if (!gv.__ghostledgerSessions) {
  gv.__ghostledgerSessions = new Map<string, RunnerSession>();
}
const sessions = gv.__ghostledgerSessions;

export function createSession(brokerId: string, kind: SessionKind): RunnerSession {
  const session: RunnerSession = {
    id: crypto.randomUUID(),
    brokerId,
    kind,
    status: 'running',
    currentStepIndex: 0,
    pauseContext: null,
    resolver: null,
    startedAt: Date.now(),
  };
  sessions.set(session.id, session);
  return session;
}

/**
 * True while a session for this broker still owns a browser. A second scan
 * (double-click, second tab) would orphan the first session *and* its
 * Chromium, and its pause resolver could never be reached again
 * (HARDENING-AUDIT.md P2-8). Scans and opt-outs share the map on purpose:
 * one browser per broker either way.
 */
export function hasActiveSession(brokerId: string): boolean {
  for (const session of sessions.values()) {
    if (
      session.brokerId === brokerId &&
      (session.status === 'running' || session.status === 'paused')
    ) {
      return true;
    }
  }
  return false;
}

/**
 * Terminal sessions are reaped 30 min after they settle, not on transition:
 * BrokerTable/OptOutRunner read the result from the *next* poll (600 ms
 * interval), so deleting on transition would hand the UI "Session not found"
 * instead of "Scan complete" (P2-8/P2-15). Paused sessions are reaped 5 min
 * after the pause — the runner's own pause deadline (T2) — so an abandoned
 * pause cannot pin an entry for the life of the process. Running sessions are
 * never reaped: T2 bounds every flow, and an in-flight poll must resolve.
 */
const TERMINAL_TTL_MS = 30 * 60_000;
const PAUSED_TTL_MS = 5 * 60_000;

export function pruneSessions(now: number = Date.now()): void {
  for (const [id, session] of sessions) {
    if (session.status === 'running') continue;
    if (session.status === 'paused') {
      if (now - (session.pausedAt ?? session.startedAt) > PAUSED_TTL_MS) {
        sessions.delete(id);
      }
      continue;
    }
    if (now - (session.settledAt ?? session.startedAt) > TERMINAL_TTL_MS) {
      sessions.delete(id);
      continue;
    }
    // First sweep after settling starts the clock (see field comment).
    session.settledAt ??= now;
  }
}

export function getSession(sessionId: string): RunnerSession | undefined {
  return sessions.get(sessionId);
}

/**
 * Clears every stored session (test isolation / hard reset). Any live
 * resolvers are dropped along with their sessions — callers awaiting a
 * pause must treat this as an abort.
 */
export function resetSessions(): void {
  sessions.clear();
}

/**
 * pauseForHuman callback wired to a session: flips it to 'paused', exposes the
 * pause context to the UI, and resolves only when a human calls submitHumanAction.
 * Always awaited by the runner — never fire-and-forget (AGENTS.md safety rule).
 */
export function pauseForSession(
  session: RunnerSession,
): (ctx: PauseContext) => Promise<PauseResult> {
  return (ctx: PauseContext): Promise<PauseResult> => {
    session.status = 'paused';
    session.pausedAt = Date.now();
    session.currentStepIndex = ctx.stepIndex;
    session.pauseContext = ctx;
    return new Promise<PauseResult>((resolve) => {
      session.resolver = resolve;
    });
  };
}
