/**
 * Idle vault auto-lock preference. Minutes; 0 means "Never" (deliberate choice —
 * the UI labels it as such, and the app never silently re-enables locking).
 */
export const AUTOLOCK_STORAGE_KEY = 'ghostledger.autolock.v1';
/** Same-document listeners (App.svelte's timer) cannot hear the `storage` event, so we emit this. */
export const AUTOLOCK_CHANGED_EVENT = 'ghostledger:autolock-changed';
export const AUTOLOCK_OPTIONS_MIN = [5, 15, 30, 60] as const;
export const AUTOLOCK_DEFAULT_MIN = 15;
export const AUTOLOCK_NEVER_MIN = 0;

export function normalizeAutoLockMinutes(raw: unknown): number {
  // Reject non-scalars outright: Number([]) and Number('') are both 0, which would
  // silently turn corrupted storage into "Never" (locking disabled).
  if (typeof raw !== 'number' && typeof raw !== 'string') return AUTOLOCK_DEFAULT_MIN;
  const minutes = typeof raw === 'number' ? raw : Number(raw.trim());
  if (!Number.isFinite(minutes)) return AUTOLOCK_DEFAULT_MIN;
  if (minutes === AUTOLOCK_NEVER_MIN) {
    // Never is only honored when the value literally says so.
    return raw === 0 || raw === '0' ? AUTOLOCK_NEVER_MIN : AUTOLOCK_DEFAULT_MIN;
  }
  return (AUTOLOCK_OPTIONS_MIN as readonly number[]).includes(minutes)
    ? minutes
    : AUTOLOCK_DEFAULT_MIN;
}

export function loadAutoLockMinutes(): number {
  try {
    const stored = window.localStorage.getItem(AUTOLOCK_STORAGE_KEY);
    if (stored === null) return AUTOLOCK_DEFAULT_MIN;
    return normalizeAutoLockMinutes(stored);
  } catch {
    return AUTOLOCK_DEFAULT_MIN;
  }
}

export function saveAutoLockMinutes(minutes: number): void {
  const normalized = normalizeAutoLockMinutes(minutes);
  try {
    window.localStorage.setItem(AUTOLOCK_STORAGE_KEY, String(normalized));
  } catch {
    // Private-mode storage failures must not break the settings UI; the session still locks
    // at the previous value for this page load.
  }
  window.dispatchEvent(new CustomEvent(AUTOLOCK_CHANGED_EVENT, { detail: normalized }));
}
