/**
 * Opt-in recheck digest scheduler (Stage 2.6 Wave B).
 *
 * Zero-knowledge boundary: the server only ever reads a boolean and two integer
 * timestamps per row (see migration v4) — the encrypted vault envelope is never
 * parsed here. The email is a fixed string to the account's own address: no
 * broker ids, no names, no counts, no profile data.
 */
import type { Mailer } from './mailer.ts';
import type { GhostLedgerStore } from './db.ts';

/** The entire content of the digest, minus the optional APP_URL line. */
export const RECHECK_DIGEST_SUBJECT =
  'You have data-broker rechecks due in your GhostLedger vault';

const DEFAULT_BATCH_SIZE = 50;
const DEFAULT_COOLDOWN_MS = 86_400_000; // one digest per user per 24h

export async function dispatchDueRecheckDigests(opts: {
  store: GhostLedgerStore;
  mailer: Mailer;
  /** Injection point for tests. */
  now?: number;
  /** Upper bound on users touched per tick. */
  batchSize?: number;
  /** Per-user idempotency window. */
  cooldownMs?: number;
  /** App link appended as a second line when configured (env.appUrl). */
  appUrl?: string | null;
}): Promise<{ sent: number; failed: number }> {
  const now = opts.now ?? Date.now();
  const batchSize = opts.batchSize ?? DEFAULT_BATCH_SIZE;
  const cooldownMs = opts.cooldownMs ?? DEFAULT_COOLDOWN_MS;
  const due = opts.store.listDueRecheckDigests({ now, cooldownMs, limit: batchSize });

  let sent = 0;
  let failed = 0;
  for (const user of due) {
    try {
      const text = opts.appUrl
        ? `${RECHECK_DIGEST_SUBJECT}\n\nOpen GhostLedger: ${opts.appUrl}`
        : RECHECK_DIGEST_SUBJECT;
      await opts.mailer.send({
        to: user.email, // recipient is the account's own (already server-side) address
        subject: RECHECK_DIGEST_SUBJECT,
        text,
      });
      // Mark per user immediately: one failure can never duplicate another's
      // send, and a failed send stays unmarked so the next tick retries it.
      opts.store.markRecheckDigestSent(user.id, now);
      sent += 1;
    } catch {
      failed += 1;
    }
  }
  return { sent, failed };
}
