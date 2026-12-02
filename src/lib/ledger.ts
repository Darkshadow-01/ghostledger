import type { AuditEntry, LedgerVerificationResult } from '../types/ghostledger';
import { sha256Hex } from './crypto';

/**
 * Ledger hashing and chain verification live here, not in `account-vault`, so that
 * `zip-import` can verify a restored chain without importing the vault module that
 * imports it back. This module deliberately imports nothing from either of them.
 */

export const GENESIS_HASH = '0'.repeat(64);

/** v6 bound `entry.id` into the ledger pre-image; v5 chains still load and re-stamp. */
export const CURRENT_SCHEMA_VERSION = 6;
export type VaultSchemaVersion = 5 | typeof CURRENT_SCHEMA_VERSION;

export async function computeEntryHash(
  entry: Omit<AuditEntry, 'entry_hash'>,
  schemaVersion: VaultSchemaVersion = CURRENT_SCHEMA_VERSION
): Promise<string> {
  const canonical = [
    entry.prev_hash,
    String(entry.seq),
    String(entry.timestamp),
    entry.action,
    entry.broker_id ?? '-',
    entry.from_state ?? '-',
    entry.to_state ?? '-',
    entry.summary,
  ];
  if (schemaVersion >= 6) canonical.push(entry.id);
  return sha256Hex(canonical.join('|'));
}

export async function verifyLedgerChain(
  entries: AuditEntry[],
  schemaVersion: VaultSchemaVersion = CURRENT_SCHEMA_VERSION
): Promise<LedgerVerificationResult> {
  let expectedPrev = GENESIS_HASH;
  for (let i = 0; i < entries.length; i += 1) {
    const entry = entries[i];
    if (entry.seq !== i + 1) {
      return {
        valid: false,
        count: entries.length,
        broken_at_seq: entry.seq,
        reason: `Sequence mismatch at entry ${i + 1}`,
      };
    }
    if (entry.prev_hash !== expectedPrev) {
      return {
        valid: false,
        count: entries.length,
        broken_at_seq: entry.seq,
        reason: `Previous hash mismatch at sequence ${entry.seq}`,
      };
    }
    const recomputed = await computeEntryHash(
      {
        seq: entry.seq,
        id: entry.id,
        timestamp: entry.timestamp,
        action: entry.action,
        broker_id: entry.broker_id,
        from_state: entry.from_state,
        to_state: entry.to_state,
        summary: entry.summary,
        prev_hash: entry.prev_hash,
      },
      schemaVersion
    );
    if (recomputed !== entry.entry_hash) {
      return {
        valid: false,
        count: entries.length,
        broken_at_seq: entry.seq,
        reason: `Digest mismatch at sequence ${entry.seq}`,
      };
    }
    expectedPrev = entry.entry_hash;
  }
  return { valid: true, count: entries.length, broken_at_seq: null, reason: null };
}

/**
 * v5 → v6 ledger migration: `entry.id` joined the pre-image, so every digest — and every
 * `prev_hash` link after it — has to be recomputed in sequence.
 *
 * Returns `null` instead of re-stamping when the legacy chain does not verify: a broken
 * chain must keep reporting broken rather than be laundered into a valid-looking v6 one.
 */
export async function migrateAuditLogV5ToV6(log: AuditEntry[]): Promise<AuditEntry[] | null> {
  if (log.length === 0) return [];
  const legacy = await verifyLedgerChain(log, 5);
  if (!legacy.valid) return null;
  const migrated: AuditEntry[] = [];
  let prev = GENESIS_HASH;
  for (const entry of log) {
    const base: Omit<AuditEntry, 'entry_hash'> = {
      seq: entry.seq,
      id: entry.id,
      timestamp: entry.timestamp,
      action: entry.action,
      broker_id: entry.broker_id,
      from_state: entry.from_state,
      to_state: entry.to_state,
      summary: entry.summary,
      prev_hash: prev,
    };
    const entry_hash = await computeEntryHash(base);
    migrated.push({ ...base, entry_hash });
    prev = entry_hash;
  }
  return migrated;
}
