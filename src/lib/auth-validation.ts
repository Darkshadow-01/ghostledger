/**
 * Shared authentication policy — the single source of truth for password/email gates on the
 * client (AuthViews, ProfileView, vault flows) and the matching checks in server.ts.
 * Every call site previously inlined the same literals; keeping them here means a policy
 * change can never drift into a UI that accepts what the server rejects, or vice versa.
 */
export const MIN_PASSWORD_LENGTH = 10;
export const MAX_PASSWORD_LENGTH = 256;

/** Shape gate used by every sign-in/sign-up/recover/reset form. */
export function isValidEmail(value: string): boolean {
  return value.trim().includes('@');
}

/** Password gate: same rule as `length >= MIN_PASSWORD_LENGTH` at the old call sites. */
export function hasMinPasswordLength(value: string): boolean {
  return value.length >= MIN_PASSWORD_LENGTH;
}
