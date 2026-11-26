/**
 * Encrypted SQLite Local Vault (SQLCipher + Argon2id).
 *
 * Rules:
 * - All PII is stored strictly inside this encrypted database.
 * - Key derived using Argon2id (m=65536, t=3, p=4, 32-byte key).
 * - PRAGMA key = "x'<hex_key>'".
 * - 15-minute inactivity auto-lock.
 * - Zero PII in logs or error messages.
 */

import Database, { type Database as DatabaseType } from 'better-sqlite3-multiple-ciphers';
import * as argon2 from 'argon2';
import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import { Profile, Address, Phone } from './schemas/profile.js';
import { BrokerRecord, Evidence, RecordState, EvidenceKind } from './schemas/record.js';
import {
  canTransition,
  transitionState,
  MissingConfirmationEvidenceError,
  type ConfirmationEvidence,
} from './state-machine.js';
import {
  GENESIS_HASH,
  computeEntryHash,
  verifyLedgerChain as verifyChain,
  type LedgerEntry,
  type LedgerVerifyResult,
} from './ledger.js';

/** Bump when the encrypted schema changes; migrateSchema() applies deltas. */
export const SCHEMA_VERSION = 4;

export class VaultLockedError extends Error {
  constructor(message = 'Vault is locked. Unlock with passphrase first.') {
    super(message);
    this.name = 'VaultLockedError';
  }
}

export class VaultAuthError extends Error {
  constructor(message = 'Invalid vault passphrase.') {
    super(message);
    this.name = 'VaultAuthError';
  }
}

export interface VaultConfig {
  vaultDir: string;
  autoLockMinutes?: number;
  /** Where evidence screenshots live. Defaults to `<vaultDir>/screenshots`. */
  screenshotsDir?: string;
}

interface VaultMeta {
  saltHex: string;
  createdAt: number;
  version: number;
}

export class Vault {
  private readonly dbPath: string;
  private readonly metaPath: string;
  private readonly screenshotsDir: string;
  private readonly autoLockMs: number;
  private db: DatabaseType | null = null;
  private lockTimer: NodeJS.Timeout | null = null;
  private derivedKeyHex: string | null = null;

  constructor(config: VaultConfig) {
    if (!fs.existsSync(config.vaultDir)) {
      fs.mkdirSync(config.vaultDir, { recursive: true, mode: 0o700 });
    }
    this.dbPath = path.join(config.vaultDir, 'vault.db');
    this.metaPath = path.join(config.vaultDir, 'vault.meta.json');
    this.screenshotsDir = config.screenshotsDir ?? path.join(config.vaultDir, 'screenshots');
    this.autoLockMs = (config.autoLockMinutes ?? 15) * 60 * 1000;
  }

  public isLocked(): boolean {
    return this.db === null;
  }

  public exists(): boolean {
    return fs.existsSync(this.dbPath) && fs.existsSync(this.metaPath);
  }

  /**
   * Derive a 32-byte SQLCipher key from passphrase and salt using Argon2id.
   */
  private async deriveKey(passphrase: string, salt: Buffer): Promise<string> {
    const rawKey = await argon2.hash(passphrase, {
      type: argon2.argon2id,
      memoryCost: 65536,
      timeCost: 3,
      parallelism: 4,
      hashLength: 32,
      raw: true,
      salt,
    });
    return rawKey.toString('hex');
  }

  private resetActivityTimer(): void {
    if (this.lockTimer) {
      clearTimeout(this.lockTimer);
    }
    this.lockTimer = setTimeout(() => {
      this.lock();
    }, this.autoLockMs);
    // Don't keep the Node.js event loop alive solely because of the lock timer
    if (this.lockTimer && typeof this.lockTimer.unref === 'function') {
      this.lockTimer.unref();
    }
  }

  /**
   * Unlock or initialize a vault with a passphrase.
   */
  public async unlock(passphrase: string): Promise<void> {
    if (passphrase.length < 8) {
      throw new Error('Passphrase must be at least 8 characters long.');
    }

    const isNew = !this.exists();
    const meta = this.ensureMeta(isNew);
    const keyHex = await this.deriveKey(passphrase, Buffer.from(meta.saltHex, 'hex'));
    this.openDatabase(keyHex, isNew);
  }

  /**
   * Unlock or initialize a vault with the account-wrapped master key
   * (Slice 2): no passphrase derivation — the key came from the account
   * store's Argon2id unwrap. Creates the vault when it does not exist yet.
   */
  public async unlockWithMasterKey(keyHex: string): Promise<void> {
    if (!/^[0-9a-f]{64}$/.test(keyHex)) {
      throw new VaultAuthError('Failed to unlock vault: incorrect passphrase or corrupted database.');
    }
    const isNew = !this.exists();
    this.ensureMeta(isNew);
    this.openDatabase(keyHex, isNew);
  }

  /** Creates the meta file for a new vault, or reads the existing one. */
  private ensureMeta(isNew: boolean): VaultMeta {
    if (isNew) {
      const salt = crypto.randomBytes(16);
      const meta: VaultMeta = {
        saltHex: salt.toString('hex'),
        createdAt: Date.now(),
        version: SCHEMA_VERSION,
      };
      fs.writeFileSync(this.metaPath, JSON.stringify(meta, null, 2), {
        encoding: 'utf-8',
        mode: 0o600,
      });
      return meta;
    }
    return JSON.parse(fs.readFileSync(this.metaPath, 'utf-8')) as VaultMeta;
  }

  /** Opens the DB with the given key, verifies it, and migrates the schema. */
  private openDatabase(keyHex: string, isNew: boolean): void {
    let testDb: DatabaseType | null = null;
    try {
      testDb = new Database(this.dbPath);
      testDb.pragma('cipher = sqlcipher');
      testDb.pragma(`key = "x'${keyHex}'"`);

      // SQLite creates the DB at the process umask (0644); the driver has no
      // mode-on-create, and a legacy 0644 file would never heal itself — so
      // chmod on every open (P3-20), same repair semantics as account.json.
      fs.chmodSync(this.dbPath, 0o600);

      // Verify key by reading/writing to sqlite_master
      testDb.prepare('SELECT count(*) FROM sqlite_master').get();

      this.db = testDb;
      this.derivedKeyHex = keyHex;
      this.initSchema();
      this.migrateSchema();
      this.resetActivityTimer();
    } catch {
      if (testDb) {
        testDb.close();
      }
      if (isNew && fs.existsSync(this.dbPath)) {
        fs.unlinkSync(this.dbPath);
      }
      throw new VaultAuthError('Failed to unlock vault: incorrect passphrase or corrupted database.');
    }
  }

  /**
   * Lock the vault and zero memory.
   */
  public lock(): void {
    if (this.lockTimer) {
      clearTimeout(this.lockTimer);
      this.lockTimer = null;
    }
    if (this.db) {
      try {
        this.db.close();
      } catch {
        // Ignore close error
      }
      this.db = null;
    }
    this.derivedKeyHex = null;
  }

  private ensureUnlocked(): DatabaseType {
    if (!this.db) {
      throw new VaultLockedError();
    }
    this.resetActivityTimer();
    return this.db;
  }

  private initSchema(): void {
    const db = this.ensureUnlocked();
    db.exec(`
      CREATE TABLE IF NOT EXISTS profile (
        id TEXT PRIMARY KEY DEFAULT 'singleton',
        name_first TEXT NOT NULL,
        name_last TEXT NOT NULL,
        name_middle TEXT,
        email TEXT NOT NULL,
        dob_year INTEGER,
        dob_month INTEGER,
        dob_day INTEGER,
        created_at INTEGER NOT NULL,
        updated_at INTEGER NOT NULL
      );

      CREATE TABLE IF NOT EXISTS addresses (
        id TEXT PRIMARY KEY,
        city TEXT NOT NULL,
        state TEXT NOT NULL,
        zip TEXT,
        street TEXT,
        is_current INTEGER NOT NULL DEFAULT 0
      );

      CREATE TABLE IF NOT EXISTS phones (
        id TEXT PRIMARY KEY,
        number TEXT NOT NULL,
        label TEXT
      );

      CREATE TABLE IF NOT EXISTS broker_records (
        id TEXT PRIMARY KEY,
        broker_id TEXT NOT NULL UNIQUE,
        state TEXT NOT NULL,
        found_at INTEGER,
        submitted_at INTEGER,
        confirmed_at INTEGER,
        recheck_due INTEGER,
        notes TEXT,
        created_at INTEGER NOT NULL,
        updated_at INTEGER NOT NULL
      );

      CREATE TABLE IF NOT EXISTS evidence (
        id TEXT PRIMARY KEY,
        broker_record_id TEXT NOT NULL REFERENCES broker_records(id) ON DELETE CASCADE,
        kind TEXT NOT NULL,
        file_path TEXT NOT NULL,
        taken_at INTEGER NOT NULL,
        sha256 TEXT
      );

      CREATE TABLE IF NOT EXISTS audit_log (
        id TEXT PRIMARY KEY,
        action TEXT NOT NULL,
        broker_id TEXT,
        timestamp INTEGER NOT NULL,
        details TEXT,
        prev_hash TEXT,
        entry_hash TEXT
      );
    `);
  }

  /**
   * v1 -> v2: profile gains a required email column (email-based opt-out
   * flows). Legacy rows get NULL email and fail Zod validation loudly on
   * read — the user must re-save their profile rather than a silent default.
   *
   * v2 -> v3: evidence gains a sha256 column (confirmation-evidence gate).
   * Legacy rows keep NULL hash and are never trusted as removal proof.
   *
   * v3 -> v4: audit_log gains prev_hash/entry_hash (hash-chained ledger).
   * Legacy rows are backfilled in insertion order so the chain is total
   * from genesis and verifyLedgerChain() stays meaningful across upgrades.
   */
  private migrateSchema(): void {
    const db = this.ensureUnlocked();
    const profileColumns = db.prepare('PRAGMA table_info(profile)').all() as Array<{ name: string }>;
    if (!profileColumns.some((c) => c.name === 'email')) {
      db.exec('ALTER TABLE profile ADD COLUMN email TEXT');
    }
    const evidenceColumns = db.prepare('PRAGMA table_info(evidence)').all() as Array<{ name: string }>;
    if (!evidenceColumns.some((c) => c.name === 'sha256')) {
      db.exec('ALTER TABLE evidence ADD COLUMN sha256 TEXT');
    }
    const auditColumns = db.prepare('PRAGMA table_info(audit_log)').all() as Array<{ name: string }>;
    if (!auditColumns.some((c) => c.name === 'prev_hash')) {
      db.exec('ALTER TABLE audit_log ADD COLUMN prev_hash TEXT');
    }
    if (!auditColumns.some((c) => c.name === 'entry_hash')) {
      db.exec('ALTER TABLE audit_log ADD COLUMN entry_hash TEXT');
    }
    this.backfillLedgerHashes();
  }

  /** Chains any hash-less audit rows (pre-v4) in insertion order. Idempotent. */
  private backfillLedgerHashes(): void {
    const db = this.ensureUnlocked();
    const rows = db
      .prepare('SELECT id, action, broker_id, timestamp, details, prev_hash, entry_hash FROM audit_log ORDER BY rowid ASC')
      .all() as LedgerEntry[];
    const update = db.prepare('UPDATE audit_log SET prev_hash = ?, entry_hash = ? WHERE id = ?');
    let prev = GENESIS_HASH;
    for (const row of rows) {
      if (row.entry_hash === null) {
        const hash = computeEntryHash(prev, row);
        update.run(prev, hash, row.id);
        prev = hash;
      } else {
        prev = row.entry_hash;
      }
    }
  }

  // ─── Profile Operations ───────────────────────────────────────────────────

  public getProfile(): Profile | null {
    const db = this.ensureUnlocked();
    const row = db.prepare('SELECT * FROM profile WHERE id = ?').get('singleton') as Record<string, unknown> | undefined;
    if (!row) return null;
    return Profile.parse({
      id: row.id,
      name_first: row.name_first,
      name_last: row.name_last,
      name_middle: row.name_middle ?? undefined,
      email: row.email,
      dob_year: row.dob_year ?? undefined,
      dob_month: row.dob_month ?? undefined,
      dob_day: row.dob_day ?? undefined,
      created_at: row.created_at,
      updated_at: row.updated_at,
    });
  }

  public saveProfile(data: Omit<Profile, 'id' | 'created_at' | 'updated_at'>): Profile {
    const db = this.ensureUnlocked();
    const now = Date.now();
    const existing = this.getProfile();
    const profile: Profile = Profile.parse({
      id: 'singleton',
      ...data,
      created_at: existing ? existing.created_at : now,
      updated_at: now,
    });

    const stmt = db.prepare(`
      INSERT INTO profile (id, name_first, name_last, name_middle, email, dob_year, dob_month, dob_day, created_at, updated_at)
      VALUES (@id, @name_first, @name_last, @name_middle, @email, @dob_year, @dob_month, @dob_day, @created_at, @updated_at)
      ON CONFLICT(id) DO UPDATE SET
        name_first = excluded.name_first,
        name_last = excluded.name_last,
        name_middle = excluded.name_middle,
        email = excluded.email,
        dob_year = excluded.dob_year,
        dob_month = excluded.dob_month,
        dob_day = excluded.dob_day,
        updated_at = excluded.updated_at
    `);

    // Persist + ledger note atomically — a failed audit write rolls the
    // profile write back so the ledger never misses a mutation.
    db.transaction(() => {
      stmt.run({
        id: profile.id,
        name_first: profile.name_first,
        name_last: profile.name_last,
        name_middle: profile.name_middle ?? null,
        email: profile.email,
        dob_year: profile.dob_year ?? null,
        dob_month: profile.dob_month ?? null,
        dob_day: profile.dob_day ?? null,
        created_at: profile.created_at,
        updated_at: profile.updated_at,
      });
      this.logAudit('save_profile', undefined, 'Profile updated in encrypted vault');
    })();

    return profile;
  }

  // ─── Addresses Operations ─────────────────────────────────────────────────

  public getAddresses(): Address[] {
    const db = this.ensureUnlocked();
    const rows = db.prepare('SELECT * FROM addresses').all() as Array<Record<string, unknown>>;
    return rows.map((r) =>
      Address.parse({
        id: r.id,
        city: r.city,
        state: r.state,
        zip: r.zip ?? undefined,
        street: r.street ?? undefined,
        is_current: Boolean(r.is_current),
      }),
    );
  }

  public addAddress(address: Address): void {
    const db = this.ensureUnlocked();
    Address.parse(address);
    db.prepare(`
      INSERT INTO addresses (id, city, state, zip, street, is_current)
      VALUES (?, ?, ?, ?, ?, ?)
    `).run(
      address.id,
      address.city,
      address.state,
      address.zip ?? null,
      address.street ?? null,
      address.is_current ? 1 : 0,
    );
  }

  public deleteAddress(id: string): void {
    const db = this.ensureUnlocked();
    db.prepare('DELETE FROM addresses WHERE id = ?').run(id);
  }

  // ─── Phones Operations ────────────────────────────────────────────────────

  public getPhones(): Phone[] {
    const db = this.ensureUnlocked();
    const rows = db.prepare('SELECT * FROM phones').all() as Array<Record<string, unknown>>;
    return rows.map((r) =>
      Phone.parse({
        id: r.id,
        number: r.number,
        label: r.label ?? undefined,
      }),
    );
  }

  public addPhone(phone: Phone): void {
    const db = this.ensureUnlocked();
    Phone.parse(phone);
    db.prepare('INSERT INTO phones (id, number, label) VALUES (?, ?, ?)').run(
      phone.id,
      phone.number,
      phone.label ?? null,
    );
  }

  public deletePhone(id: string): void {
    const db = this.ensureUnlocked();
    db.prepare('DELETE FROM phones WHERE id = ?').run(id);
  }

  // ─── Broker Records Operations ────────────────────────────────────────────

  public getBrokerRecords(): BrokerRecord[] {
    const db = this.ensureUnlocked();
    const rows = db.prepare('SELECT * FROM broker_records').all() as Array<Record<string, unknown>>;
    return rows.map((r) =>
      BrokerRecord.parse({
        id: r.id,
        broker_id: r.broker_id,
        state: r.state,
        found_at: r.found_at ?? undefined,
        submitted_at: r.submitted_at ?? undefined,
        confirmed_at: r.confirmed_at ?? undefined,
        recheck_due: r.recheck_due ?? undefined,
        notes: r.notes ?? undefined,
        created_at: r.created_at,
        updated_at: r.updated_at,
      }),
    );
  }

  public getBrokerRecord(brokerId: string): BrokerRecord | null {
    const db = this.ensureUnlocked();
    const r = db.prepare('SELECT * FROM broker_records WHERE broker_id = ?').get(brokerId) as Record<string, unknown> | undefined;
    if (!r) return null;
    return BrokerRecord.parse({
      id: r.id,
      broker_id: r.broker_id,
      state: r.state,
      found_at: r.found_at ?? undefined,
      submitted_at: r.submitted_at ?? undefined,
      confirmed_at: r.confirmed_at ?? undefined,
      recheck_due: r.recheck_due ?? undefined,
      notes: r.notes ?? undefined,
      created_at: r.created_at,
      updated_at: r.updated_at,
    });
  }

  /**
   * Transition broker record state with validation.
   * No caller may UPDATE state directly — this is the only write path.
   *
   * `confirmed_removed` is evidence-gated: the confirmation summary is
   * built here by re-hashing the on-disk after-submit screenshot, so a
   * caller cannot claim removal without local proof.
   */
  public updateBrokerState(
    brokerId: string,
    targetState: RecordState,
    notes?: string,
    /** Recheck deadline (unix ms); provided = reset the recheck clock. */
    recheckDue?: number,
  ): BrokerRecord {
    const db = this.ensureUnlocked();
    const existing = this.getBrokerRecord(brokerId);
    const now = Date.now();
    const fromState = existing ? existing.state : null;
    // Structural validity first (InvalidTransitionError), then the evidence
    // gate — a never-submitted record must report the structural error.
    const confirmation =
      targetState === 'confirmed_removed' && canTransition(fromState, 'confirmed_removed')
        ? this.buildConfirmationEvidence(fromState, existing)
        : undefined;
    const transitionResult = transitionState(fromState, targetState, notes, confirmation);

    // Persist + ledger note atomically: a failed audit write rolls the
    // state change back so the two can never diverge.
    return db.transaction(() => {
      const record = existing
        ? this.applyTransition(existing, transitionResult.state, transitionResult.notes, now, recheckDue)
        : this.insertRecord(brokerId, transitionResult.state, transitionResult.notes, now, recheckDue);

      this.logAudit(
        'state_transition',
        brokerId,
        `State changed from ${existing?.state ?? 'none'} to ${targetState}`,
      );
      return record;
    })();
  }

  /**
   * Builds proof for `confirmed_removed` from after-submit evidence:
   * file still on disk, hash unchanged since capture, taken at/after
   * submission. Throws MissingConfirmationEvidenceError otherwise —
   * legacy NULL-hash rows are never trusted.
   */
  private buildConfirmationEvidence(
    fromState: RecordState | null,
    record: BrokerRecord | null,
  ): ConfirmationEvidence {
    if (!record || record.submitted_at === undefined) {
      throw new MissingConfirmationEvidenceError(
        fromState,
        'record has no submission timestamp — submit an opt-out first.',
      );
    }
    const candidates = this.getEvidenceForRecord(record.id).filter(
      (e) => e.kind === 'after_submit',
    );
    for (const ev of candidates) {
      if (ev.sha256 === null) continue;
      const resolved = this.resolveEvidencePath(ev.file_path);
      if (!fs.existsSync(resolved)) continue;
      const actual = crypto.createHash('sha256').update(fs.readFileSync(resolved)).digest('hex');
      if (actual !== ev.sha256) continue;
      if (ev.taken_at < record.submitted_at) continue;
      return { sha256: ev.sha256, takenAt: ev.taken_at, submittedAt: record.submitted_at };
    }
    throw new MissingConfirmationEvidenceError(
      fromState,
      'no valid after-submit evidence — need an untampered screenshot taken at or after submission.',
    );
  }

  /** Overlays a validated transition onto an existing record (Zod-checked). */
  private applyTransition(
    existing: BrokerRecord,
    state: RecordState,
    notes: string | undefined,
    now: number,
    recheckDue: number | undefined,
  ): BrokerRecord {
    const record = BrokerRecord.parse({
      ...existing,
      state,
      found_at: state === 'found' ? now : existing.found_at,
      submitted_at: state === 'submitted' ? now : existing.submitted_at,
      confirmed_at: state === 'confirmed_removed' ? now : existing.confirmed_at,
      recheck_due: recheckDue ?? existing.recheck_due,
      notes: notes ?? existing.notes,
      updated_at: now,
    });
    this.persistBrokerRecord(record);
    return record;
  }

  /** Creates the first record for a broker from a null initial state. */
  private insertRecord(
    brokerId: string,
    state: RecordState,
    notes: string | undefined,
    now: number,
    recheckDue: number | undefined,
  ): BrokerRecord {
    const record = BrokerRecord.parse({
      id: crypto.randomUUID(),
      broker_id: brokerId,
      state,
      found_at: state === 'found' ? now : undefined,
      submitted_at: state === 'submitted' ? now : undefined,
      confirmed_at: state === 'confirmed_removed' ? now : undefined,
      recheck_due: recheckDue,
      notes,
      created_at: now,
      updated_at: now,
    });
    this.persistBrokerRecord(record);
    return record;
  }

  /** Single INSERT/UPDATE statement for broker_records. */
  private persistBrokerRecord(record: BrokerRecord): void {
    const db = this.ensureUnlocked();
    db.prepare(`
      INSERT INTO broker_records (id, broker_id, state, found_at, submitted_at, confirmed_at, recheck_due, notes, created_at, updated_at)
      VALUES (@id, @broker_id, @state, @found_at, @submitted_at, @confirmed_at, @recheck_due, @notes, @created_at, @updated_at)
      ON CONFLICT(id) DO UPDATE SET
        state = excluded.state,
        found_at = excluded.found_at,
        submitted_at = excluded.submitted_at,
        confirmed_at = excluded.confirmed_at,
        recheck_due = excluded.recheck_due,
        notes = excluded.notes,
        updated_at = excluded.updated_at
    `).run({
      id: record.id,
      broker_id: record.broker_id,
      state: record.state,
      found_at: record.found_at ?? null,
      submitted_at: record.submitted_at ?? null,
      confirmed_at: record.confirmed_at ?? null,
      recheck_due: record.recheck_due ?? null,
      notes: record.notes ?? null,
      created_at: record.created_at,
      updated_at: record.updated_at,
    });
  }

  // ─── Evidence Operations ──────────────────────────────────────────────────

  public addEvidence(brokerRecordId: string, kind: EvidenceKind, filePath: string): Evidence {
    const db = this.ensureUnlocked();
    const resolved = this.resolveEvidencePath(filePath);
    if (!fs.existsSync(resolved)) {
      throw new Error(
        `Screenshot file not found on disk: ${path.basename(resolved)} — evidence without a file is not recorded.`,
      );
    }
    const sha256 = crypto.createHash('sha256').update(fs.readFileSync(resolved)).digest('hex');
    const now = Date.now();
    const evidence = Evidence.parse({
      id: crypto.randomUUID(),
      broker_record_id: brokerRecordId,
      kind,
      file_path: filePath,
      taken_at: now,
      sha256,
    });

    db.prepare(`
      INSERT INTO evidence (id, broker_record_id, kind, file_path, taken_at, sha256)
      VALUES (?, ?, ?, ?, ?, ?)
    `).run(evidence.id, evidence.broker_record_id, evidence.kind, evidence.file_path, evidence.taken_at, evidence.sha256);

    return evidence;
  }

  public getEvidenceForRecord(brokerRecordId: string): Evidence[] {
    const db = this.ensureUnlocked();
    const rows = db.prepare('SELECT * FROM evidence WHERE broker_record_id = ? ORDER BY taken_at ASC').all(brokerRecordId) as Array<Record<string, unknown>>;
    return rows.map((r) =>
      Evidence.parse({
        id: r.id,
        broker_record_id: r.broker_record_id,
        kind: r.kind,
        file_path: r.file_path,
        taken_at: r.taken_at,
        sha256: r.sha256 ?? null,
      }),
    );
  }

  /** Resolves an evidence path (absolute as-is, basename against screenshotsDir). */
  private resolveEvidencePath(filePath: string): string {
    return path.isAbsolute(filePath) ? filePath : path.join(this.screenshotsDir, filePath);
  }

  // ─── Audit & Wipe Operations ──────────────────────────────────────────────

  public logAudit(action: string, brokerId?: string, details?: string): void {
    if (!this.db) return;
    const entry = {
      action,
      broker_id: brokerId ?? null,
      timestamp: Date.now(),
      details: details ?? null,
    };
    const prevHash = this.ledgerTipHash();
    try {
      this.db.prepare(`
        INSERT INTO audit_log (id, action, broker_id, timestamp, details, prev_hash, entry_hash)
        VALUES (?, ?, ?, ?, ?, ?, ?)
      `).run(
        crypto.randomUUID(),
        entry.action,
        entry.broker_id,
        entry.timestamp,
        entry.details,
        prevHash,
        computeEntryHash(prevHash, entry),
      );
    } catch (err) {
      // Rethrow so paired mutations roll back — a dropped audit row would
      // let state and ledger diverge. Message carries action/brokerId only:
      // never `details` or the profile (zero PII in error reports).
      const sqliteMsg = err instanceof Error ? err.message : 'unknown write error';
      throw new Error(`Audit log write failed (${action}, ${brokerId ?? 'no-broker'}): ${sqliteMsg}`);
    }
  }

  /** entry_hash of the newest audit row; genesis when the ledger is empty. */
  private ledgerTipHash(): string {
    const row = this.db
      ?.prepare('SELECT entry_hash FROM audit_log ORDER BY rowid DESC LIMIT 1')
      .get() as { entry_hash: string | null } | undefined;
    return row?.entry_hash ?? GENESIS_HASH;
  }

  /**
   * Moves only the recheck deadline — schedule bookkeeping for zero-transition
   * recheck commits (evidence + audit note leave state untouched by design).
   * Never touches `state` or any other column.
   */
  public resetRecheckClock(brokerId: string, recheckDue: number): void {
    const db = this.ensureUnlocked();
    db.prepare('UPDATE broker_records SET recheck_due = ? WHERE broker_id = ?').run(
      recheckDue,
      brokerId,
    );
  }

  /**
   * Atomically records a zero-transition recheck: fresh deadline + ledger
   * note land together or not at all — a failed audit write rolls the
   * deadline back, so state and ledger never diverge.
   */
  public commitRecheck(brokerId: string, note: string, recheckDue: number): void {
    const db = this.ensureUnlocked();
    db.transaction(() => {
      this.resetRecheckClock(brokerId, recheckDue);
      this.logAudit('recheck', brokerId, note);
    })();
  }

  public getAuditLog(): LedgerEntry[] {
    const db = this.ensureUnlocked();
    // rowid tiebreak keeps equal timestamps in insertion order (chain order
    // is the reverse of this list).
    return db.prepare('SELECT * FROM audit_log ORDER BY timestamp DESC, rowid DESC').all() as LedgerEntry[];
  }

  /** Verifies the hash chain over all audit rows in insertion order. */
  public verifyLedgerChain(): LedgerVerifyResult {
    const db = this.ensureUnlocked();
    const entries = db
      .prepare('SELECT id, action, broker_id, timestamp, details, prev_hash, entry_hash FROM audit_log ORDER BY rowid ASC')
      .all() as LedgerEntry[];
    return verifyChain(entries);
  }

  /**
   * Passphrase-verified wipe of all local vault data: encrypted DB,
   * meta (salt), WAL/SHM sidecars, and evidence screenshots.
   *
   * The passphrase is verified FIRST against the on-disk DB — a wrong
   * passphrase throws VaultAuthError before anything is touched. On
   * success every artifact is deleted and this handle is reset to
   * locked/empty so the app returns to first-run Setup.
   */
  public async wipe(passphrase: string): Promise<void> {
    if (this.exists()) {
      await this.verifyPassphraseForWipe(passphrase);
    }
    this.lock();
    for (const f of [
      this.dbPath,
      this.metaPath,
      `${this.dbPath}-shm`,
      `${this.dbPath}-wal`,
    ]) {
      if (fs.existsSync(f)) {
        fs.unlinkSync(f);
      }
    }
    if (fs.existsSync(this.screenshotsDir)) {
      fs.rmSync(this.screenshotsDir, { recursive: true, force: true });
    }
  }

  /** Proves the passphrase opens the encrypted DB without mutating any state. */
  private async verifyPassphraseForWipe(passphrase: string): Promise<void> {
    const meta = JSON.parse(fs.readFileSync(this.metaPath, 'utf-8')) as VaultMeta;
    const keyHex = await this.deriveKey(passphrase, Buffer.from(meta.saltHex, 'hex'));
    let testDb: DatabaseType | null = null;
    try {
      testDb = new Database(this.dbPath);
      testDb.pragma('cipher = sqlcipher');
      testDb.pragma(`key = "x'${keyHex}'"`);
      testDb.prepare('SELECT count(*) FROM sqlite_master').get();
    } catch {
      throw new VaultAuthError('Wipe rejected: incorrect passphrase. Nothing was deleted.');
    } finally {
      if (testDb) {
        try {
          testDb.close();
        } catch {
          // Ignore close error
        }
      }
    }
  }
}
