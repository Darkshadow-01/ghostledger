'use server';

import path from 'node:path';
import { getVault, screenshotsDir } from '../lib/vault-instance';
import { loadBrokerSpec } from '../lib/broker-loader';
import {
  FlowRunner,
  type PauseContext,
  type PauseResult,
} from '@ghostledger/runner';
import { InvalidTransitionError, MissingConfirmationEvidenceError, type BrokerSpec, type Profile, type RecordState, type Vault } from '@ghostledger/core';
import { commitWithEvidence } from '../lib/transitions';
import { buildRunnerProfile } from '../lib/runner-profile';
import { getMockUrlRewriteMap } from '../lib/mock-brokers';
import {
  createSession,
  getSession,
  pauseForSession,
  pruneSessions,
  type RunnerSession,
} from '../lib/sessions';

export async function startOptOutSession(brokerId: string, profileUrl?: string): Promise<{
  sessionId: string;
  error?: string;
}> {
  const vault = getVault();
  if (vault.isLocked()) {
    return { sessionId: '', error: 'Vault is locked' };
  }

  let profile: Profile;
  try {
    const loaded = vault.getProfile();
    if (!loaded) {
      return { sessionId: '', error: 'Profile not configured' };
    }
    profile = loaded;
  } catch {
    return {
      sessionId: '',
      error: 'Saved profile is missing its required email — re-save your profile on the Setup page.',
    };
  }

  const spec = loadBrokerSpec(brokerId);
  if (!spec) {
    return { sessionId: '', error: `Unknown broker: ${brokerId}` };
  }

  const session = createSession(brokerId, 'opt_out');
  void runOptOutFlow(session, spec, profile, profileUrl);
  return { sessionId: session.id };
}

/** Background opt-out execution: every pause is awaited and surfaced to the UI. */
async function runOptOutFlow(
  session: RunnerSession,
  spec: BrokerSpec,
  profile: Profile,
  profileUrl?: string,
): Promise<void> {
  const vault = getVault();
  try {
    const urlRewriteMap = getMockUrlRewriteMap(spec, 'opt_out');
    const runner = new FlowRunner({
      headless: process.env.GHOSTLEDGER_HEADLESS === '1',
      screenshotsDir,
      pauseForHuman: pauseForSession(session),
      // Attestation for the pre-flight gate: web always passes real lock state.
      vaultUnlocked: !vault.isLocked(),
      // Offline-safety: e2e env var redirects the initial URL to the local mock.
      ...(urlRewriteMap ? { urlRewriteMap } : {}),
    });

    const result = await runner.runFlow(
      spec,
      'opt_out',
      buildRunnerProfile(vault, profile, profileUrl),
    );

    if (result.aborted) {
      session.status = 'aborted';
      session.error = result.error ?? 'Aborted by user';
      return;
    }
    if (!result.completed) {
      session.status = 'error';
      session.error = result.error ?? 'Execution error';
      return;
    }
    finishOptOut(vault, session, spec, result.evidencePaths);
  } catch (err: unknown) {
    session.status = 'error';
    session.error = err instanceof Error ? err.message : String(err);
  }
}

/**
 * Email flows take two validated steps (→ submitted → awaiting_email);
 * other types land on submitted. Evidence is linked before the first
 * transition so a rejected transition can never lose screenshots.
 */
function finishOptOut(
  vault: Vault,
  session: RunnerSession,
  spec: { id: string; opt_out_type: string },
  evidencePaths: string[],
): void {
  const targets: RecordState[] =
    spec.opt_out_type === 'email' ? ['submitted', 'awaiting_email'] : ['submitted'];
  const note = `Assisted removal submitted via headed browser (${spec.opt_out_type})`;
  const outcome = commitWithEvidence(
    vault,
    session.brokerId,
    targets,
    evidencePaths,
    'after_submit',
    note,
  );
  if (outcome.ok) {
    session.resultState = outcome.state;
    session.status = 'completed';
  } else {
    session.status = 'error';
    session.error = outcome.error;
  }
}

export async function getSessionStatus(sessionId: string): Promise<{
  status: RunnerSession['status'];
  brokerId?: string;
  state?: string;
  pauseContext?: {
    reason: string;
    instruction: string;
    screenshotFilename: string;
  } | null;
  error?: string;
}> {
  // Reap expired sessions before reading (P2-15): the map would otherwise
  // grow for the lifetime of the server process.
  pruneSessions();
  const session = getSession(sessionId);
  if (!session) {
    return { status: 'error', error: 'Session not found' };
  }

  let pauseContextFormatted = null;
  if (session.pauseContext) {
    pauseContextFormatted = {
      reason: session.pauseContext.reason,
      instruction: session.pauseContext.instruction,
      screenshotFilename: path.basename(session.pauseContext.screenshotBefore),
    };
  }

  return {
    status: session.status,
    brokerId: session.brokerId,
    state: session.resultState,
    pauseContext: pauseContextFormatted,
    error: session.error,
  };
}

export async function submitHumanAction(
  sessionId: string,
  action: 'continue' | 'abort',
  userNotes?: string,
): Promise<{ success: boolean; error?: string }> {
  const session = getSession(sessionId);
  if (!session) {
    return { success: false, error: 'Session not found' };
  }

  if (session.status !== 'paused' || !session.resolver) {
    return { success: false, error: 'Session is not currently awaiting a human action' };
  }

  session.status = 'running';
  session.pauseContext = null;

  const resolver = session.resolver;
  session.resolver = null;

  resolver({ action, userNotes });
  return { success: true };
}

export async function markEmailConfirmed(brokerId: string): Promise<{
  success: boolean;
  error?: string;
}> {
  const vault = getVault();
  try {
    vault.updateBrokerState(
      brokerId,
      'confirmed_removed',
      'User verified email confirmation link was clicked',
    );
    return { success: true };
  } catch (err: unknown) {
    if (err instanceof MissingConfirmationEvidenceError) {
      // Evidence gate: no valid on-disk proof — state must NOT advance.
      return {
        success: false,
        error: `Removal not confirmed for "${brokerId}": ${err.reason} The state was not changed.`,
      };
    }
    if (err instanceof InvalidTransitionError) {
      return {
        success: false,
        error: `Cannot confirm removal for "${brokerId}" from state '${err.fromState ?? 'unscanned'}' — run a scan and submit an opt-out first.`,
      };
    }
    throw err;
  }
}
