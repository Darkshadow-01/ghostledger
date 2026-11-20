import path from 'node:path';
import {
  InvalidTransitionError,
  type BrokerRecord,
  type EvidenceKind,
  type RecordState,
  type Vault,
} from '@ghostledger/core';

export type CommitOutcome =
  | { ok: true; state: RecordState }
  | { ok: false; error: string };

/**
 * Run each target transition, then attach evidence.
 *
 * Evidence attaches AFTER a successful transition so `taken_at >= submitted_at`
 * — the confirmation-evidence gate re-hashes after-submit screenshots and
 * rejects proof that predates the submission. A rejected transition still
 * attaches the screenshots first (Phase A rule: never lose evidence) and
 * returns a clear error with state left unchanged — never a thrown crash.
 * Zero targets means "this recheck must not change state": evidence and an
 * audit note are recorded and the current state is returned as-is.
 */
export function commitWithEvidence(
  vault: Vault,
  brokerId: string,
  targets: RecordState[],
  evidencePaths: string[],
  kind: EvidenceKind,
  note: string,
  /** Fresh recheck deadline (unix ms); persisted on every scan commit (D5). */
  recheckDue?: number,
): CommitOutcome {
  const existing = vault.getBrokerRecord(brokerId);

  if (targets.length === 0) {
    return commitUnchanged(vault, brokerId, existing, evidencePaths, kind, note, recheckDue);
  }

  let record: BrokerRecord;
  try {
    record = applyTargets(vault, brokerId, targets, note, recheckDue);
  } catch (err) {
    if (err instanceof InvalidTransitionError) {
      if (existing) attachEvidence(vault, existing.id, evidencePaths, kind);
      return invalidOutcome(brokerId, err, existing);
    }
    throw err;
  }

  attachEvidence(vault, record.id, evidencePaths, kind);
  return { ok: true, state: record.state };
}

/** Zero-target recheck: attach evidence + audit note; state stays put. */
function commitUnchanged(
  vault: Vault,
  brokerId: string,
  existing: BrokerRecord | null,
  evidencePaths: string[],
  kind: EvidenceKind,
  note: string,
  recheckDue?: number,
): CommitOutcome {
  if (!existing) {
    return {
      ok: false,
      error: `Cannot record a recheck for "${brokerId}" — no broker record exists yet.`,
    };
  }
  attachEvidence(vault, existing.id, evidencePaths, kind);
  // Deadline + audit note atomically (or not at all) — never diverge.
  if (recheckDue !== undefined) {
    vault.commitRecheck(brokerId, note, recheckDue);
  } else {
    vault.logAudit('recheck', brokerId, note);
  }
  return { ok: true, state: existing.state };
}

/** Runs each target transition in order; throws InvalidTransitionError on the first invalid step. */
function applyTargets(
  vault: Vault,
  brokerId: string,
  targets: RecordState[],
  note: string,
  recheckDue?: number,
): BrokerRecord {
  if (targets.length === 0) {
    throw new Error('commitWithEvidence requires at least one target state');
  }
  let record = vault.updateBrokerState(brokerId, targets[0]!, note, recheckDue);
  for (let i = 1; i < targets.length; i++) {
    record = vault.updateBrokerState(brokerId, targets[i]!, note, recheckDue);
  }
  return record;
}

/** Clear, PII-free error for a rejected transition (broker id only). */
function invalidOutcome(
  brokerId: string,
  err: InvalidTransitionError,
  existing: BrokerRecord | null,
): CommitOutcome {
  const from = err.fromState ?? 'unscanned';
  const saved = existing
    ? 'screenshots linked to the existing record'
    : 'screenshots kept on disk (no record yet)';
  return {
    ok: false,
    error: `Cannot move "${brokerId}" from '${from}' to '${err.toState}' — state left at '${from}', ${saved}.`,
  };
}

/** Evidence files are referenced by PII-free basename only ({uuid}-{kind}.png). */
function attachEvidence(
  vault: Vault,
  recordId: string,
  evidencePaths: string[],
  kind: EvidenceKind,
): void {
  for (const p of evidencePaths) {
    vault.addEvidence(recordId, kind, path.basename(p));
  }
}
