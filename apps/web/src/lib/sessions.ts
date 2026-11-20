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
  };
  sessions.set(session.id, session);
  return session;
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
    session.currentStepIndex = ctx.stepIndex;
    session.pauseContext = ctx;
    return new Promise<PauseResult>((resolve) => {
      session.resolver = resolve;
    });
  };
}
