/**
 * Pure SHA-256 hash chain over audit_log rows.
 *
 * Chain order = insertion order (rowid ASC). genesis prev_hash = '0' x 64.
 * entry_hash = sha256(prev_hash + '\n' + canonicalPayload(entry)).
 * No I/O here — the Vault loads rows and calls verifyLedgerChain().
 */
import crypto from 'node:crypto';

export const GENESIS_HASH = '0'.repeat(64);

export interface LedgerEntry {
  id: string;
  action: string;
  broker_id: string | null;
  timestamp: number;
  details: string | null;
  prev_hash: string | null;
  entry_hash: string | null;
}

export interface LedgerVerifyResult {
  ok: boolean;
  entries: LedgerEntry[];
  /** id of the first entry that failed verification (when ok === false). */
  firstBrokenId?: string;
  tipHash: string;
}

/** Deterministic payload serialization — fixed key order, NULLs preserved. */
export function canonicalAuditPayload(entry: {
  action: string;
  broker_id: string | null;
  timestamp: number;
  details: string | null;
}): string {
  return JSON.stringify({
    action: entry.action,
    broker_id: entry.broker_id,
    timestamp: entry.timestamp,
    details: entry.details,
  });
}

export function computeEntryHash(prevHash: string, entry: {
  action: string;
  broker_id: string | null;
  timestamp: number;
  details: string | null;
}): string {
  return crypto
    .createHash('sha256')
    .update(`${prevHash}\n${canonicalAuditPayload(entry)}`)
    .digest('hex');
}

/** Walks entries in chain order; stops at the first broken link. */
export function verifyLedgerChain(entries: LedgerEntry[]): LedgerVerifyResult {
  let prev = GENESIS_HASH;
  let tipHash = GENESIS_HASH;
  for (const entry of entries) {
    if (
      entry.prev_hash !== prev ||
      entry.entry_hash === null ||
      entry.entry_hash !== computeEntryHash(prev, entry)
    ) {
      return { ok: false, entries, firstBrokenId: entry.id, tipHash };
    }
    prev = entry.entry_hash;
    tipHash = entry.entry_hash;
  }
  return { ok: true, entries, tipHash };
}
