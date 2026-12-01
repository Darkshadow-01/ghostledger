import type { BrokerRecord, BrokerSpec, UserProfile } from '../types/ghostledger';
import { runPreFlight } from './preflight';
import { isRecheckDue } from './state-machine';

/** D4 priority: (2) active exposure -> (1) recheck overdue -> (0) everything else. */
export function sweepPriority(
  record: BrokerRecord | undefined,
  now: number
): 2 | 1 | 0 {
  if (!record) return 0;
  if (record.state === 'found' || record.state === 'reappeared') return 2;
  if (isRecheckDue(record, now)) return 1;
  return 0;
}

/**
 * Guided sweep queue: preflight-ready specs ordered by the D4 priority rule, stable
 * within ties (input order preserved). Blocked brokers (incomplete profile, invalid
 * spec) never enter the queue — they are surfaced by the existing batch pre-flight
 * summary instead.
 */
export function buildSweepQueue(params: {
  specs: readonly BrokerSpec[];
  records: Readonly<Record<string, BrokerRecord>>;
  profile: UserProfile | null;
  mode: 'scan' | 'opt_out';
  now?: number;
}): BrokerSpec[] {
  const now = params.now ?? Date.now();
  const ready = params.specs.filter(
    (spec) =>
      // Retired brokers have no working opt-out endpoint — never queue them.
      spec.spec_status !== 'retired' &&
      runPreFlight({
        vaultUnlocked: true,
        profile: params.profile,
        spec,
        record: params.records[spec.id],
        mode: params.mode,
      }).ok
  );

  return ready
    .map((spec, index) => ({
      spec,
      index,
      priority: sweepPriority(params.records[spec.id], now),
    }))
    .sort((a, b) => b.priority - a.priority || a.index - b.index)
    .map((entry) => entry.spec);
}
