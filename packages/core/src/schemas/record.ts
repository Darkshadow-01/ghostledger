/**
 * BrokerRecord and Evidence — Zod schemas for removal tracking.
 * These contain ZERO PII — only broker IDs, states, timestamps, and local paths.
 */
import { z } from 'zod';

export const RecordState = z.enum([
  'not_found',
  'found',
  'submitted',
  'awaiting_email',
  'confirmed_removed',
  'reappeared',
]);

export type RecordState = z.infer<typeof RecordState>;

export const BrokerRecord = z.object({
  id: z.string().uuid(),
  broker_id: z.string().regex(/^[a-z0-9-]+$/),
  state: RecordState,
  found_at: z.number().int().optional(),
  submitted_at: z.number().int().optional(),
  confirmed_at: z.number().int().optional(),
  recheck_due: z.number().int().optional(),
  notes: z.string().optional(),
  created_at: z.number().int(),
  updated_at: z.number().int(),
});

export const EvidenceKind = z.enum(['before_scan', 'after_submit', 'recheck']);
export type EvidenceKind = z.infer<typeof EvidenceKind>;

export const Evidence = z.object({
  id: z.string().uuid(),
  broker_record_id: z.string().uuid(),
  kind: EvidenceKind,
  /** Relative to ~/.ghostledger/screenshots/ — never contains PII */
  file_path: z.string().min(1),
  taken_at: z.number().int(),
  /**
   * sha256 of the screenshot file at capture time. Nullable only for
   * legacy (pre-v3) rows whose hash was never recorded — those are never
   * trusted as confirmation evidence.
   */
  sha256: z.string().regex(/^[0-9a-f]{64}$/).nullable(),
});

export type BrokerRecord = z.infer<typeof BrokerRecord>;
export type Evidence = z.infer<typeof Evidence>;
