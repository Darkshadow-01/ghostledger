'use server';

import { getVault, screenshotsDir } from '../lib/vault-instance';
import { loadAllBrokerSpecs, loadBrokerSpec } from '../lib/broker-loader';
import { FlowRunner } from '@ghostledger/runner';
import { commitWithEvidence } from '../lib/transitions';
import { buildRunnerProfile } from '../lib/runner-profile';
import { createSession, hasActiveSession, pauseForSession, type RunnerSession } from '../lib/sessions';
import { getMockUrlRewriteMap } from '../lib/mock-brokers';
import type { Profile, BrokerRecord, Evidence, EvidenceKind, BrokerSpec, RecordState, ScanListing, Vault } from '@ghostledger/core';
import { resolveScanTarget, computeRecheckDue, isRecheckDue } from '@ghostledger/core';
import { appClockNow } from '../lib/clock';

export interface BrokerListItem {
  spec: BrokerSpec;
  record: BrokerRecord | null;
  latestEvidence: Evidence | null;
  /** Due-for-recheck flag — computed server-side with the read-site clock. */
  dueForRecheck: boolean;
}

export async function getBrokersWithStatus(): Promise<BrokerListItem[]> {
  const vault = getVault();
  const specs = loadAllBrokerSpecs();
  const isLocked = vault.isLocked();

  if (isLocked) {
    return specs.map((spec) => ({
      spec,
      record: null,
      latestEvidence: null,
      dueForRecheck: false,
    }));
  }

  const records = vault.getBrokerRecords();
  const recordsMap = new Map<string, BrokerRecord>(records.map((r) => [r.broker_id, r]));
  const now = appClockNow();

  return specs.map((spec) => {
    const record = recordsMap.get(spec.id) ?? null;
    let latestEvidence: Evidence | null = null;
    if (record) {
      const evidenceList = vault.getEvidenceForRecord(record.id);
      if (evidenceList.length > 0) {
        latestEvidence = evidenceList[evidenceList.length - 1] ?? null;
      }
    }
    return {
      spec,
      record,
      latestEvidence,
      dueForRecheck: record ? isRecheckDue(record, now) : false,
    };
  });
}

/**
 * Starts a background scan session. Returns immediately with a sessionId the
 * UI polls; any pause_for_human step (e.g. CAPTCHA) surfaces the real pause
 * modal — never auto-continued (AGENTS.md safety rule).
 */
export async function startBrokerScan(brokerId: string): Promise<{
  sessionId: string;
  error?: string;
}> {
  // One browser per broker: a double-click or second tab would otherwise
  // orphan the first session and its Chromium (HARDENING-AUDIT.md P2-8).
  if (hasActiveSession(brokerId)) {
    return { sessionId: '', error: 'Scan already running' };
  }
  const vault = getVault();
  if (vault.isLocked()) {
    return { sessionId: '', error: 'Vault is locked' };
  }

  const spec = loadBrokerSpec(brokerId);
  if (!spec) {
    return { sessionId: '', error: `Unknown broker ID: ${brokerId}` };
  }

  let profile: Profile;
  try {
    const loaded = vault.getProfile();
    if (!loaded) {
      return { sessionId: '', error: 'Profile not configured yet. Complete profile setup first.' };
    }
    profile = loaded;
  } catch {
    return {
      sessionId: '',
      error: 'Saved profile is missing its required email — re-save your profile on the Setup page.',
    };
  }

  const session = createSession(brokerId, 'scan');
  void runScanFlow(session, spec, profile);
  return { sessionId: session.id };
}

/** Background scan execution: run flow, classify, commit evidence + state. */
async function runScanFlow(
  session: RunnerSession,
  spec: BrokerSpec,
  profile: Profile,
): Promise<void> {
  const vault = getVault();
  try {
    const urlRewriteMap = getMockUrlRewriteMap(spec, 'search');
    const runner = new FlowRunner({
      headless: process.env.GHOSTLEDGER_HEADLESS === '1',
      screenshotsDir,
      pauseForHuman: pauseForSession(session),
      // Attestation for the pre-flight gate: web always passes real lock state.
      vaultUnlocked: !vault.isLocked(),
      // Offline-safety: e2e env var redirects the initial URL to the local mock.
      ...(urlRewriteMap ? { urlRewriteMap } : {}),
    });

    const result = await runner.runFlow(spec, 'search', buildRunnerProfile(vault, profile));

    if (result.aborted) {
      session.status = 'aborted';
      session.error = result.error ?? 'Scan aborted by human';
      return;
    }
    if (!result.completed || !result.listingState) {
      session.status = 'error';
      session.error = result.error ?? 'Scan did not complete';
      return;
    }
    // Real clock on writes (D6): the recheck deadline is persisted state.
    const recheckDue = computeRecheckDue(Date.now(), spec.recheck_days);
    finishScan(vault, session, result.listingState, result.evidencePaths, recheckDue);
  } catch (err: unknown) {
    session.status = 'error';
    session.error = err instanceof Error ? err.message : String(err);
  }
}

/**
 * Classifies the scan via resolveScanTarget: a recheck may yield no target
 * (state untouched — evidence + audit note only, history never overwritten).
 */
function finishScan(
  vault: Vault,
  session: RunnerSession,
  listingState: ScanListing,
  evidencePaths: string[],
  recheckDue: number,
): void {
  const existing = vault.getBrokerRecord(session.brokerId);
  const target = resolveScanTarget(existing?.state ?? null, listingState);
  const kind: EvidenceKind = existing ? 'recheck' : 'before_scan';
  const targets: RecordState[] = target === null ? [] : [target];
  const outcome = commitWithEvidence(
    vault,
    session.brokerId,
    targets,
    evidencePaths,
    kind,
    scanNote(existing, listingState, target),
    recheckDue,
  );
  if (outcome.ok) {
    session.resultState = outcome.state;
    session.status = 'completed';
  } else {
    session.status = 'error';
    session.error = outcome.error;
  }
}

/** Audit note for a scan commit — broker id/state only, never profile data. */
function scanNote(
  existing: BrokerRecord | null,
  listing: ScanListing,
  target: RecordState | null,
): string {
  if (!existing) {
    return listing === 'found'
      ? 'Listing discovered during browser scan'
      : 'No listing found during browser scan';
  }
  if (target === null) {
    return `Recheck: listing status "${listing}" — state unchanged at '${existing.state}'`;
  }
  return `Recheck reclassified listing status "${listing}" to '${target}'`;
}
