/**
 * Stage 2.7 Wave A — defensive restore-side ZIP reader.
 *
 * The archive is attacker-controlled input: this module validates structure
 * (EOCD → central directory → local headers), rejects ZIP-slip names against a
 * strict allowlist, enforces anti-ZIP-bomb bounds on the *claimed* sizes before
 * any read, verifies CRC-32 per entry, SHA-256 for every evidence file, and the
 * audit hash chain — then rebuilds typed vault data. It never touches the
 * session or the network; `restoreVaultFromZip` in account-vault.ts owns that.
 */
import type {
  AuditEntry,
  BrokerRecord,
  CustomBroker,
  EvidenceItem,
  EvidenceKind,
  Jurisdiction,
  RecordState,
  UserProfile,
} from '../types/ghostledger';
import { crc32 } from './zip';
import { BROKER_MAP } from './brokers';
import { validateCustomBrokerInput } from './custom-brokers';
import { sha256Hex } from './crypto';
// Circular with account-vault (it owns the restore orchestrator and imports this
// reader); only hoisted function declarations cross the cycle, never at eval time.
import { migrateAuditLogV5ToV6, verifyLedgerChain } from './ledger';

export interface RestoredArchive {
  records: Record<string, BrokerRecord>;
  profile: UserProfile | null;
  custom_brokers: CustomBroker[];
  audit_log: AuditEntry[];
}

// Security bounds (enforced on claimed sizes before reading, and on actual
// bytes afterwards). See tasks/plan-stage2-7.md for the rationale.
const MAX_ENTRIES = 512;
const MAX_NAME_BYTES = 200;
const MAX_JSON_BYTES = 264 * 1024;
const MAX_EVIDENCE_BYTES = 1_500_000;
const MAX_TOTAL_BYTES = 3_000_000;

const ALLOWED_DOCS = new Set(['manifest.json', 'ledger.json', 'profile.json']);
const REQUIRED_DOCS = ['manifest.json', 'ledger.json', 'profile.json'];
const EVIDENCE_NAME_RE = /^evidence\/[A-Za-z0-9][A-Za-z0-9._-]{0,63}\.(png|jpg|txt|bin)$/;

const RECORD_STATES: readonly RecordState[] = [
  'not_scanned',
  'not_found',
  'found',
  'submitted',
  'awaiting_email',
  'confirmed_removed',
  'reappeared',
];
const EVIDENCE_KINDS: readonly EvidenceKind[] = [
  'scan_found',
  'scan_not_found',
  'after_submit',
  'recheck',
  'abort_note',
  'broker_reply',
];
const HEX64_RE = /^[0-9a-f]{64}$/;

function fail(message: string): never {
  throw new Error(`Restore rejected: ${message}`);
}

/** Error messages are shown to the user: escape and bound any archive-supplied name. */
function safeName(name: string): string {
  return JSON.stringify(name.length > 64 ? `${name.slice(0, 64)}…` : name);
}

function isSafeTs(value: unknown): value is number {
  return typeof value === 'number' && Number.isSafeInteger(value) && value >= 0;
}

function requireTs(value: unknown, field: string): number {
  if (!isSafeTs(value)) fail(`invalid ${field} in ledger.json.`);
  return value;
}

function optionalTs(value: unknown, field: string): number | null {
  if (value === null || value === undefined) return null;
  return requireTs(value, field);
}

function asState(value: unknown, where: string): RecordState {
  if (typeof value !== 'string' || !RECORD_STATES.includes(value as RecordState)) {
    fail(`invalid record state in ${where}.`);
  }
  return value as RecordState;
}

function bytesToBase64(bytes: Uint8Array): string {
  let bin = '';
  const CHUNK = 0x8000; // stay under the function-argument limit
  for (let i = 0; i < bytes.length; i += CHUNK) {
    bin += String.fromCharCode(...bytes.subarray(i, i + CHUNK));
  }
  return btoa(bin);
}

function mimeFromExt(ext: string): string {
  if (ext === 'png') return 'image/png';
  if (ext === 'jpg') return 'image/jpeg';
  if (ext === 'txt') return 'text/plain';
  return 'application/octet-stream';
}

function findEocd(view: DataView, length: number): number {
  // EOCD is 22 bytes + an optional comment (≤65535): scan the whole possible tail.
  const first = Math.max(0, length - 65_557);
  for (let i = length - 22; i >= first; i -= 1) {
    if (view.getUint32(i, true) === 0x06054b50) return i;
  }
  return fail('ZIP structure is invalid.');
}

function parseJsonDoc(data: Uint8Array | undefined, name: string): Record<string, unknown> {
  if (!data) fail(`missing required entry: ${name}.`);
  let parsed: unknown;
  try {
    parsed = JSON.parse(new TextDecoder().decode(data));
  } catch {
    fail(`${name} is not valid JSON.`);
  }
  if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed)) {
    fail(`${name} must be a JSON object.`);
  }
  return parsed as Record<string, unknown>;
}

/**
 * Parse and fully validate a GhostLedger backup archive.
 * Rejects (throws, message safe to display) at the first violation.
 */
export async function parseRestoreArchive(
  bytes: Uint8Array,
  opts: { accountEmail: string }
): Promise<RestoredArchive> {
  if (bytes.length < 22) fail('ZIP structure is invalid.');
  const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
  const u16 = (p: number): number => view.getUint16(p, true);
  const u32 = (p: number): number => view.getUint32(p, true);

  // --- central directory walk: names, bounds, duplicates — before any read ---
  const eocd = findEocd(view, bytes.length);
  const count = u16(eocd + 10);
  const centralSize = u32(eocd + 12);
  const centralOffset = u32(eocd + 16);
  if (count > MAX_ENTRIES) fail(`too many entries (limit ${MAX_ENTRIES}).`);
  if (centralOffset > eocd || centralOffset + centralSize > eocd) {
    fail('ZIP structure is invalid.');
  }

  interface Central {
    name: string;
    crc: number;
    csize: number;
    usize: number;
    localOffset: number;
  }
  const centrals: Central[] = [];
  const seen = new Set<string>();
  const centralEnd = centralOffset + centralSize;
  let cursor = centralOffset;
  let totalClaimed = 0;
  for (let i = 0; i < count; i += 1) {
    if (cursor + 46 > centralEnd || u32(cursor) !== 0x02014b50) {
      fail('ZIP structure is invalid.');
    }
    const method = u16(cursor + 10);
    const crc = u32(cursor + 16);
    const csize = u32(cursor + 20);
    const usize = u32(cursor + 24);
    const nameLen = u16(cursor + 28);
    const extraLen = u16(cursor + 30);
    const commentLen = u16(cursor + 32);
    const localOffset = u32(cursor + 42);
    if (cursor + 46 + nameLen + extraLen + commentLen > centralEnd) {
      fail('ZIP structure is invalid.');
    }
    if (nameLen > MAX_NAME_BYTES) fail('entry name not allowed (too long).');
    const name = new TextDecoder().decode(bytes.subarray(cursor + 46, cursor + 46 + nameLen));
    const allowed =
      ALLOWED_DOCS.has(name) || (name.startsWith('evidence/') && EVIDENCE_NAME_RE.test(name));
    if (!allowed) fail(`entry name not allowed: ${safeName(name)}.`);
    if (seen.has(name)) fail(`duplicate entry: ${safeName(name)}.`);
    seen.add(name);
    if (method !== 0) fail('compression method must be store (0).');
    const limit = ALLOWED_DOCS.has(name) ? MAX_JSON_BYTES : MAX_EVIDENCE_BYTES;
    if (usize > limit || csize > limit) fail(`entry too large: ${safeName(name)}.`);
    totalClaimed += usize;
    if (totalClaimed > MAX_TOTAL_BYTES) {
      fail('archive exceeds the 3 MB uncompressed limit.');
    }
    if (localOffset + 30 > bytes.length) fail('ZIP structure is invalid.');
    centrals.push({ name, crc, csize, usize, localOffset });
    cursor += 46 + nameLen + extraLen + commentLen;
  }
  if (cursor !== centralEnd) fail('ZIP structure is invalid.');
  for (const doc of REQUIRED_DOCS) {
    if (!seen.has(doc)) fail(`missing required entry: ${doc}.`);
  }

  // --- local headers + payload reads + CRC-32 ---
  const payloads = new Map<string, Uint8Array>();
  for (const c of centrals) {
    const off = c.localOffset;
    if (u32(off) !== 0x04034b50) fail('ZIP structure is invalid.');
    const nameLen = u16(off + 26);
    const extraLen = u16(off + 28);
    if (u16(off + 8) !== 0) fail('compression method must be store (0).');
    if (u32(off + 18) !== c.csize || u32(off + 22) !== c.usize) {
      fail('ZIP structure is invalid.');
    }
    const localName = new TextDecoder().decode(bytes.subarray(off + 30, off + 30 + nameLen));
    if (localName !== c.name) fail('ZIP structure is invalid.');
    const start = off + 30 + nameLen + extraLen;
    if (start + c.csize > bytes.length) fail('ZIP structure is invalid.');
    const data = bytes.subarray(start, start + c.csize);
    if (crc32(data) !== c.crc) fail(`CRC mismatch: ${safeName(c.name)}.`);
    payloads.set(c.name, data);
  }

  // --- manifest: schema, export time, counts vs actual JSON lengths ---
  const manifest = parseJsonDoc(payloads.get('manifest.json'), 'manifest.json');
  if (manifest.schema_version !== 5 && manifest.schema_version !== 6) {
    fail('manifest schema version must be 5 or 6.');
  }
  const archiveVersion = manifest.schema_version === 5 ? 5 : 6;
  const exportedAt = typeof manifest.exported_at === 'string' ? Date.parse(manifest.exported_at) : NaN;
  const exportedAtMs = Number.isFinite(exportedAt) ? exportedAt : 0;
  const counts = manifest.counts as Record<string, unknown> | undefined;

  // --- ledger: records, custom brokers, evidence meta, audit chain ---
  const ledger = parseJsonDoc(payloads.get('ledger.json'), 'ledger.json');
  const recordsRaw = ledger.records;
  const customsRaw = ledger.custom_brokers;
  const evidenceRaw = ledger.evidence;
  const auditRaw = ledger.audit_log;
  if (!Array.isArray(recordsRaw) || !Array.isArray(evidenceRaw) || !Array.isArray(auditRaw)) {
    fail('ledger.json must carry records, evidence and audit_log arrays.');
  }
  if (!Array.isArray(customsRaw)) fail('ledger.json must carry a custom_brokers array.');
  if (
    !counts ||
    counts.brokers !== recordsRaw.length ||
    counts.evidence_files !== evidenceRaw.length ||
    counts.audit_entries !== auditRaw.length
  ) {
    fail('manifest counts do not match the archive contents.');
  }

  const records: Record<string, BrokerRecord> = {};
  for (const raw of recordsRaw) {
    if (!raw || typeof raw !== 'object' || Array.isArray(raw)) {
      fail('invalid record in ledger.json.');
    }
    const r = raw as Record<string, unknown>;
    const brokerId = r.broker_id;
    if (typeof brokerId !== 'string' || !brokerId || brokerId.length > 200) {
      fail('invalid broker_id in ledger.json.');
    }
    if (records[brokerId]) fail(`duplicate record for ${safeName(brokerId)}.`);
    if (typeof r.profile_url !== 'string') fail('invalid record in ledger.json.');
    const submitted = optionalTs(r.submitted_at, 'submitted_at');
    const confirmed = optionalTs(r.confirmed_at, 'confirmed_at');
    const recheck = optionalTs(r.recheck_due, 'recheck_due');
    const lastChecked = optionalTs(r.last_checked_at, 'last_checked_at');
    const updated = optionalTs(r.updated_at, 'updated_at');
    records[brokerId] = {
      broker_id: brokerId,
      state: asState(r.state, 'ledger.json'),
      profile_url: r.profile_url,
      submitted_at: submitted,
      confirmed_at: confirmed,
      recheck_due: recheck,
      last_checked_at: lastChecked,
      // Legacy archives carry no updated_at: fall back to the newest known
      // timestamp (or the export time) rather than 0/NaN.
      updated_at: updated ?? Math.max(submitted ?? 0, confirmed ?? 0, recheck ?? 0, lastChecked ?? 0, exportedAtMs),
      evidence: [],
    };
  }

  const customs: CustomBroker[] = [];
  const customIds = new Set<string>();
  const customDomains = new Set<string>();
  for (const raw of customsRaw) {
    if (!raw || typeof raw !== 'object' || Array.isArray(raw)) {
      fail('invalid custom broker in ledger.json.');
    }
    const c = raw as Record<string, unknown>;
    if (
      typeof c.id !== 'string' ||
      !c.id ||
      customIds.has(c.id) ||
      typeof c.name !== 'string' ||
      typeof c.opt_out_url !== 'string' ||
      typeof c.jurisdiction !== 'string' ||
      typeof c.recheck_days !== 'number' ||
      !isSafeTs(c.created_at)
    ) {
      fail('invalid custom broker in ledger.json.');
    }
    if (BROKER_MAP[c.id]) fail(`custom broker id collides with the catalog (${safeName(c.id)}).`);
    let validated;
    try {
      validated = validateCustomBrokerInput({
        name: c.name,
        opt_out_url: c.opt_out_url,
        jurisdiction: c.jurisdiction as Jurisdiction,
        recheck_days: c.recheck_days,
      });
    } catch (err) {
      fail(`invalid custom broker: ${err instanceof Error ? err.message : String(err)}.`);
    }
    if (customDomains.has(validated.domain)) {
      fail(`a custom broker for ${validated.domain} already exists in the archive.`);
    }
    customIds.add(c.id);
    customDomains.add(validated.domain);
    customs.push({
      id: c.id,
      name: validated.name,
      domain: validated.domain,
      opt_out_url: validated.opt_out_url,
      jurisdiction: validated.jurisdiction,
      recheck_days: validated.recheck_days,
      created_at: c.created_at,
    });
  }

  for (const raw of evidenceRaw) {
    if (!raw || typeof raw !== 'object' || Array.isArray(raw)) {
      fail('invalid evidence metadata in ledger.json.');
    }
    const m = raw as Record<string, unknown>;
    const id = m.id;
    const brokerId = m.broker_id;
    if (typeof id !== 'string' || !id || typeof brokerId !== 'string') {
      fail('invalid evidence metadata in ledger.json.');
    }
    const record = records[brokerId];
    if (!record) fail(`evidence references unknown broker ${safeName(brokerId)}.`);
    if (typeof m.kind !== 'string' || !EVIDENCE_KINDS.includes(m.kind as EvidenceKind)) {
      fail('invalid evidence kind in ledger.json.');
    }
    const sha = m.sha256;
    if (typeof sha !== 'string' || !HEX64_RE.test(sha)) {
      fail('invalid evidence SHA-256 in ledger.json.');
    }
    const takenAt = requireTs(m.taken_at, 'evidence taken_at');
    const archivePath = m.archive_path;
    if (typeof archivePath !== 'string') fail('invalid evidence metadata in ledger.json.');
    const data = payloads.get(archivePath);
    if (!data) fail(`evidence file missing for ${safeName(id)}.`);
    const actualSha = await sha256Hex(data);
    if (actualSha !== sha) fail(`evidence SHA-256 mismatch: ${safeName(archivePath)}.`);

    const ext = archivePath.slice(archivePath.lastIndexOf('.') + 1);
    const file_name = typeof m.file_name === 'string' ? m.file_name : `${id}.${ext}`;
    const mime_type =
      typeof m.mime_type === 'string' && m.mime_type && m.mime_type.length <= 64
        ? m.mime_type
        : mimeFromExt(ext);
    const note = typeof m.note === 'string' ? m.note : '';
    // Pre-v6 archives carry no origin: never invent a stronger claim than a receipt.
    const origin =
      m.origin === 'extension_capture' || m.origin === 'uploaded_screenshot'
        ? m.origin
        : 'self_attested_receipt';
    const item: EvidenceItem = {
      id,
      broker_id: brokerId,
      kind: m.kind as EvidenceKind,
      origin,
      // `source` is deliberately not restored: an archive is user-supplied and
      // must never claim an independent probe. Absent means user_attested.
      file_name,
      mime_type,
      data_url: `data:${mime_type};base64,${bytesToBase64(data)}`,
      sha256: sha,
      taken_at: takenAt,
      note,
    };
    record.evidence.push(item);
  }

  const audit: AuditEntry[] = [];
  for (const raw of auditRaw) {
    if (!raw || typeof raw !== 'object' || Array.isArray(raw)) {
      fail('invalid audit entry in ledger.json.');
    }
    const a = raw as Record<string, unknown>;
    if (
      !isSafeTs(a.seq) ||
      !isSafeTs(a.timestamp) ||
      typeof a.id !== 'string' ||
      typeof a.action !== 'string' ||
      !a.action ||
      typeof a.summary !== 'string' ||
      typeof a.prev_hash !== 'string' ||
      typeof a.entry_hash !== 'string' ||
      (a.broker_id !== null && typeof a.broker_id !== 'string')
    ) {
      fail('invalid audit entry in ledger.json.');
    }
    const fromState = a.from_state === null ? null : asState(a.from_state, 'audit entry');
    const toState = a.to_state === null ? null : asState(a.to_state, 'audit entry');
    audit.push({
      seq: a.seq,
      id: a.id,
      timestamp: a.timestamp,
      action: a.action as AuditEntry['action'],
      broker_id: a.broker_id as string | null,
      from_state: fromState,
      to_state: toState,
      summary: a.summary,
      prev_hash: a.prev_hash,
      entry_hash: a.entry_hash,
    });
  }
  // A v5 archive carries the pre-v6 pre-image; re-stamp it to v6 so the restored vault is
  // internally consistent with every entry appended after the restore.
  let auditLog: AuditEntry[];
  if (archiveVersion === 5) {
    const migrated = await migrateAuditLogV5ToV6(audit);
    if (!migrated) fail('audit ledger chain is broken.');
    auditLog = migrated;
  } else {
    const chain = await verifyLedgerChain(audit);
    if (!chain.valid) fail('audit ledger chain is broken.');
    auditLog = audit;
  }

  // --- profile: the archive must belong to the restoring account ---
  const profileDoc = parseJsonDoc(payloads.get('profile.json'), 'profile.json');
  if (typeof profileDoc.account_email !== 'string' || profileDoc.account_email !== opts.accountEmail) {
    fail('archive belongs to a different account.');
  }
  const profileRaw = profileDoc.profile;
  let restoredProfile: UserProfile | null = null;
  if (profileRaw !== null && profileRaw !== undefined) {
    if (typeof profileRaw !== 'object' || Array.isArray(profileRaw)) {
      fail('invalid profile.json.');
    }
    const p = profileRaw as Record<string, unknown>;
    if (!isSafeTs(p.updated_at)) fail('invalid profile.json.');
    const urls = p.broker_profile_urls;
    if (!urls || typeof urls !== 'object' || Array.isArray(urls)) fail('invalid profile.json.');
    for (const v of Object.values(urls)) {
      if (typeof v !== 'string') fail('invalid profile.json.');
    }
    restoredProfile = p as unknown as UserProfile;
  }

  return { records, profile: restoredProfile, custom_brokers: customs, audit_log: auditLog };
}
