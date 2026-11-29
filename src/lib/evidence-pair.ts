import type { EvidenceItem } from '../types/ghostledger';

export interface EvidencePair {
  after: EvidenceItem;
  /** Latest `scan_found` at or before the submission; null = orphan after. */
  before: EvidenceItem | null;
}

/**
 * Pair each `after_submit` snapshot with the latest `scan_found` whose `taken_at` is at or
 * before the submission's. Pairs render as a two-column Before | After card; items with no
 * counterpart (orphan after, unconsumed scan, other kinds) render exactly as before.
 *
 * A scan_found referenced by a pair is lifted into that pair (not duplicated as a
 * standalone card); the same scan may legitimately serve as `before` for two submissions
 * when no newer scan exists between them.
 */
export function pairBeforeAfter(evidence: readonly EvidenceItem[]): {
  pairs: EvidencePair[];
  singles: EvidenceItem[];
} {
  const scans = evidence.filter((item) => item.kind === 'scan_found');
  const pairs: EvidencePair[] = evidence
    .filter((item) => item.kind === 'after_submit')
    .map((after) => {
      let before: EvidenceItem | null = null;
      for (const scan of scans) {
        if (scan.taken_at > after.taken_at) continue;
        // Strictly-greater keeps the LATEST qualifying scan; ties resolve to the first
        // in input order so identical input always yields identical output.
        if (before === null || scan.taken_at > before.taken_at) before = scan;
      }
      return { after, before };
    });

  const referenced = new Set(
    pairs.map((pair) => pair.before?.id).filter((id): id is string => id !== undefined)
  );
  const singles = evidence.filter(
    (item) =>
      item.kind !== 'after_submit' &&
      !(item.kind === 'scan_found' && referenced.has(item.id))
  );

  return { pairs, singles };
}
