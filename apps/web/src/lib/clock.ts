/**
 * READ-SITE ONLY clock: adds GHOSTLEDGER_CLOCK_OFFSET_MS (e2e sets +40d) to
 * Date.now() for time-dependent UI reads — due-for-recheck badges and the
 * overdue statutory-notice gate. Vault writes and audit timestamps must
 * always use the real Date.now() (D6).
 */
export function appClockNow(): number {
  const offset = Number(process.env.GHOSTLEDGER_CLOCK_OFFSET_MS ?? '0');
  return Date.now() + (Number.isFinite(offset) ? offset : 0);
}
