/**
 * Sign-up recovery back-check (Phase 4).
 *
 * The recovery key is shown once; a checkbox alone proves nothing. Pick one
 * non-"GL" segment and require the person to type it back before the vault
 * opens. Pure so the gate is deterministic and testable.
 */
export interface RecoveryCheck {
  /** Index into the split key, always >= 1 (never the "GL" prefix). */
  index: number;
  segment: string;
}

export function pickRecoverySegment(
  recoveryKey: string,
  rand: () => number = Math.random
): RecoveryCheck {
  const parts = recoveryKey.split('-').filter((p) => p.length > 0);
  const candidates = parts.slice(1);
  if (candidates.length === 0) return { index: 0, segment: '' };
  const pick = Math.min(candidates.length - 1, Math.floor(rand() * candidates.length));
  return { index: pick + 1, segment: candidates[pick] };
}

export function recoverySegmentMatches(expected: string, input: string): boolean {
  if (!expected) return false;
  return input.trim().toUpperCase() === expected.trim().toUpperCase();
}
