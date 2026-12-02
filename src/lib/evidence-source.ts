import type { EvidenceItem, EvidenceOrigin } from '../types/ghostledger';

/**
 * The only place a `probe_verified` claim can originate.
 *
 * An automated extension scan observed the page itself. Everything else — a
 * screenshot the user picked, a locally rendered receipt, an imported archive —
 * is a user assertion, however sincere, and must never borrow the probe's
 * authority.
 */
export function evidenceSource(item: {
  origin: EvidenceOrigin;
  kind: EvidenceItem['kind'];
}): 'user_attested' | 'probe_verified' {
  if (item.origin !== 'extension_capture') return 'user_attested';
  // Only the automated read of the page is a probe. A confirmation capture is the
  // human's own proof of submission; an abort note observes nothing.
  const probeKinds: EvidenceItem['kind'][] = ['scan_found', 'scan_not_found', 'recheck'];
  return probeKinds.includes(item.kind) ? 'probe_verified' : 'user_attested';
}
