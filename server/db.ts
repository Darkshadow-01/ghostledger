import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import { DatabaseSync } from 'node:sqlite';

export type SecuritySeverity = 'info' | 'warning' | 'critical';

export interface DbUserRow {
  id: string;
  email: string;
  password_hash: string;
  recovery_verifier_hash: string;
  account_envelope: string;
  vault_envelope: string;
  created_at: number;
  updated_at: number;
  /** Stage 2.6 Wave B: opt-in recheck digest flag (0/1). Server-side preference only. */
  recheck_alerts_enabled: number;
  /** Earliest client-computed recheck due time (epoch ms); NULL = none scheduled. */
  next_recheck_at: number | null;
  /** When the last digest went out (epoch ms); NULL = never. */
  last_digest_sent_at: number | null;
}

export interface DbSessionRow {
  id: string;
  token_hash: string;
  csrf_token: string;
  user_id: string;
  ip_address: string;
  user_agent: string;
  expires_at: number;
  created_at: number;
  last_seen_at: number;
}

export interface DbPasswordResetRow {
  id: string;
  user_id: string;
  token_hash: string;
  expires_at: number;
  used_at: number | null;
  created_at: number;
}

export interface DbMfaRow {
  user_id: string;
  secret_b64: string;
  enabled_at: number | null;
  created_at: number;
}

export interface DbMfaChallengeRow {
  id: string;
  user_id: string;
  token_hash: string;
  expires_at: number;
  used_at: number | null;
  created_at: number;
}

export interface DbSecurityEventRow {
  id: string;
  user_id: string | null;
  event_type: string;
  severity: SecuritySeverity;
  ip_address: string;
  user_agent: string;
  summary: string;
  created_at: number;
}

const PASSWORD_RESET_TTL_MS = 15 * 60 * 1000;
const MFA_CHALLENGE_TTL_MS = 5 * 60 * 1000;
const SESSION_TTL_MS = 7 * 24 * 60 * 60 * 1000;

export function sha256HexServer(input: string): string {
  return crypto.createHash('sha256').update(input).digest('hex');
}

function scryptAsync(
  secret: string,
  salt: Buffer,
  options: { N: number; r: number; p: number }
): Promise<Buffer> {
  // crypto.scrypt runs on the libuv thread pool, so request-path hashing no longer blocks the
  // event loop: one synchronous scrypt was ~100ms of global stall (including /api/health).
  return new Promise((resolve, reject) => {
    crypto.scrypt(secret, salt, 64, options, (err, derived) =>
      err ? reject(err) : resolve(derived)
    );
  });
}

export async function hashSecretScrypt(secret: string): Promise<string> {
  const salt = crypto.randomBytes(16);
  const derived = await scryptAsync(secret, salt, { N: 16384, r: 8, p: 1 });
  return `scrypt$16384$8$1$${salt.toString('base64')}$${derived.toString('base64')}`;
}

export async function verifySecretScrypt(secret: string, stored: string): Promise<boolean> {
  const parts = stored.split('$');
  if (parts.length !== 6 || parts[0] !== 'scrypt') {
    return false;
  }
  const N = Number(parts[1]);
  const r = Number(parts[2]);
  const p = Number(parts[3]);
  const salt = Buffer.from(parts[4], 'base64');
  const expected = Buffer.from(parts[5], 'base64');
  if (!Number.isFinite(N) || !Number.isFinite(r) || !Number.isFinite(p) || expected.length !== 64) {
    return false;
  }
  const actual = await scryptAsync(secret, salt, { N, r, p });
  return crypto.timingSafeEqual(actual, expected);
}

const SECURITY_EVENT_RETENTION_MS = 90 * 24 * 60 * 60 * 1000;
const SECURITY_EVENT_MAX_ROWS = 50_000;
// Anonymous rows (probes, unauthenticated noise) get their own budget so they
// can never evict the attributed audit trail under the shared row cap.
const SECURITY_EVENT_ANON_MAX_ROWS = 10_000;

export interface SchemaMigration {
  version: number;
  name: string;
  up: (db: DatabaseSync) => void;
}

/**
 * Versioned schema history. Each entry runs exactly once inside a transaction and stamps
 * PRAGMA user_version, so a failing migration rolls back completely and never advances the
 * version. `CREATE ... IF NOT EXISTS` in version 1 lets an existing pre-versioning database
 * (user_version 0 with tables already present) adopt the migration path without touching data.
 */
export const SCHEMA_MIGRATIONS: SchemaMigration[] = [
  {
    version: 1,
    name: 'initial-schema',
    up(db) {
      db.exec(`
    CREATE TABLE IF NOT EXISTS users (
      id TEXT PRIMARY KEY,
      email TEXT UNIQUE NOT NULL,
      password_hash TEXT NOT NULL,
      recovery_verifier_hash TEXT NOT NULL,
      account_envelope TEXT NOT NULL,
      vault_envelope TEXT NOT NULL,
      created_at INTEGER NOT NULL,
      updated_at INTEGER NOT NULL
    );

    CREATE TABLE IF NOT EXISTS sessions (
      id TEXT PRIMARY KEY,
      token_hash TEXT UNIQUE NOT NULL,
      csrf_token TEXT NOT NULL,
      user_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
      ip_address TEXT NOT NULL,
      user_agent TEXT NOT NULL,
      expires_at INTEGER NOT NULL,
      created_at INTEGER NOT NULL,
      last_seen_at INTEGER NOT NULL
    );

    CREATE INDEX IF NOT EXISTS idx_sessions_user_id ON sessions(user_id);
    CREATE INDEX IF NOT EXISTS idx_sessions_expires_at ON sessions(expires_at);

    CREATE TABLE IF NOT EXISTS password_resets (
      id TEXT PRIMARY KEY,
      user_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
      token_hash TEXT UNIQUE NOT NULL,
      expires_at INTEGER NOT NULL,
      used_at INTEGER,
      created_at INTEGER NOT NULL
    );

    CREATE INDEX IF NOT EXISTS idx_password_resets_user ON password_resets(user_id);

    CREATE TABLE IF NOT EXISTS security_events (
      id TEXT PRIMARY KEY,
      user_id TEXT REFERENCES users(id) ON DELETE CASCADE,
      event_type TEXT NOT NULL,
      severity TEXT NOT NULL,
      ip_address TEXT NOT NULL,
      user_agent TEXT NOT NULL,
      summary TEXT NOT NULL,
      created_at INTEGER NOT NULL
    );

    CREATE INDEX IF NOT EXISTS idx_security_events_user_ts
      ON security_events(user_id, created_at DESC);
    CREATE INDEX IF NOT EXISTS idx_security_events_ts
      ON security_events(created_at DESC);
  `);
    },
  },
  {
    version: 2,
    name: 'zero-knowledge-identity',
    up(db) {
      // The server cannot decrypt vault_envelope, so it cannot prove these columns are
      // mirrored in the encrypted vault. Abort rather than silently destroy identity data;
      // an operator who has verified mirroring (or taken a backup) can opt in explicitly.
      // A pre-versioning database (user_version 0) may lack the columns entirely — then
      // there is nothing to audit and nothing to drop.
      const present = new Set(
        (db.prepare('PRAGMA table_info(users)').all() as Array<{ name: string }>).map(
          (row) => row.name
        )
      );
      const piiColumns = ['first_name', 'last_name', 'city', 'state'].filter((name) =>
        present.has(name)
      );
      if (piiColumns.length > 0) {
        const unverified = db
          .prepare(
            `SELECT email FROM users WHERE ${piiColumns
              .map((name) => `trim(${name}) <> ''`)
              .join(' OR ')}`
          )
          .all() as Array<{ email: string }>;
        if (unverified.length > 0) {
          if (process.env.GL_ALLOW_UNVERIFIED_PII_DROP !== 'true') {
            const shown = unverified
              .slice(0, 10)
              .map((row) => row.email)
              .join(', ');
            const more = unverified.length > 10 ? ` (+${unverified.length - 10} more)` : '';
            throw new Error(
              `cannot verify server-side PII is mirrored in the encrypted vault for ` +
                `${unverified.length} account(s): ${shown}${more}. The server cannot decrypt ` +
                `vault_envelope to check. Confirm each profile was saved from a client (or restore ` +
                `a backup), then re-run with GL_ALLOW_UNVERIFIED_PII_DROP=true to accept losing the ` +
                `plaintext copy.`
            );
          }
          console.warn(
            `[GhostLedger] GL_ALLOW_UNVERIFIED_PII_DROP: dropping plaintext PII for ` +
              `${unverified.length} account(s) without vault verification.`
          );
        }
        for (const name of piiColumns) {
          db.exec(`ALTER TABLE users DROP COLUMN ${name}`);
        }
      }
    },
  },
  {
    version: 3,
    name: 'mfa-totp',
    up(db) {
      db.exec(`
    CREATE TABLE IF NOT EXISTS user_mfa (
      user_id     TEXT PRIMARY KEY REFERENCES users(id) ON DELETE CASCADE,
      secret_b64  TEXT NOT NULL,
      enabled_at  INTEGER,              -- NULL = enrolled but not yet verified
      created_at  INTEGER NOT NULL
    );

    CREATE TABLE IF NOT EXISTS mfa_recovery_codes (
      id TEXT PRIMARY KEY,
      user_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
      code_hash TEXT NOT NULL UNIQUE,   -- sha256(normalized code): 50-bit codes, no scrypt needed
      used_at INTEGER,
      created_at INTEGER NOT NULL
    );

    CREATE TABLE IF NOT EXISTS mfa_challenges (
      id TEXT PRIMARY KEY,
      user_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
      token_hash TEXT UNIQUE NOT NULL,
      expires_at INTEGER NOT NULL,
      used_at INTEGER,
      created_at INTEGER NOT NULL
    );

    CREATE INDEX IF NOT EXISTS idx_mfa_recovery_user ON mfa_recovery_codes(user_id);
    CREATE INDEX IF NOT EXISTS idx_mfa_challenges_user ON mfa_challenges(user_id);
  `);
    },
  },
  {
    version: 4,
    name: 'recheck-digest-alerts',
    up(db) {
      // Zero-knowledge scheduling state (Stage 2.6 Wave B): a boolean and two
      // integer timestamps — no broker ids, no names, no counts, ever.
      db.exec(`
    ALTER TABLE users ADD COLUMN recheck_alerts_enabled INTEGER NOT NULL DEFAULT 0;
    ALTER TABLE users ADD COLUMN next_recheck_at INTEGER;
    ALTER TABLE users ADD COLUMN last_digest_sent_at INTEGER;
  `);
    },
  },
  {
    version: 5,
    name: 'evidence-blobs',
    up(db) {
      // Content-addressed, client-encrypted evidence: ciphertext only, keyed by the
      // plaintext SHA-256 the vault already records. No filenames, no broker ids, no PII.
      db.exec(`
    CREATE TABLE IF NOT EXISTS evidence_blobs (
      user_id        TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
      blob_sha256    TEXT NOT NULL,
      iv_b64         TEXT NOT NULL,
      ciphertext_b64 TEXT NOT NULL,
      created_at     INTEGER NOT NULL,
      PRIMARY KEY (user_id, blob_sha256)
    );
  `);
    },
  },
];

export const LATEST_SCHEMA_VERSION =
  SCHEMA_MIGRATIONS[SCHEMA_MIGRATIONS.length - 1].version;

/**
 * Apply every pending migration in order. Each one runs in its own transaction and stamps
 * PRAGMA user_version inside that transaction, so either the migration and its version stamp
 * both land, or neither does — the database stays bootable at the previous version.
 */
export function runMigrations(
  db: DatabaseSync,
  migrations: SchemaMigration[] = SCHEMA_MIGRATIONS
): void {
  const row = db.prepare('PRAGMA user_version').get() as { user_version: number };
  const current = row.user_version;
  const pending = migrations
    .filter((m) => Number.isInteger(m.version) && m.version > current)
    .sort((a, b) => a.version - b.version);

  for (const migration of pending) {
    db.exec('BEGIN IMMEDIATE');
    try {
      migration.up(db);
      db.exec(`PRAGMA user_version = ${migration.version}`);
      db.exec('COMMIT');
    } catch (err) {
      db.exec('ROLLBACK');
      const detail = err instanceof Error ? err.message : String(err);
      throw new Error(
        `Schema migration ${migration.version} (${migration.name}) failed and was rolled back: ${detail}`
      );
    }
  }
}

export function createDatabase(dbPath: string): DatabaseSync {
  const dir = path.dirname(dbPath);
  fs.mkdirSync(dir, { recursive: true, mode: 0o700 });
  const db = new DatabaseSync(dbPath);
  try {
    fs.chmodSync(dbPath, 0o600);
  } catch {
    // Non-POSIX filesystems may ignore chmod
  }

  db.exec(`
    PRAGMA journal_mode = WAL;
    PRAGMA foreign_keys = ON;
    PRAGMA secure_delete = ON;
  `);

  runMigrations(db);

  return db;
}

export class GhostLedgerStore {
  private readonly db: DatabaseSync;

  constructor(dbPath: string) {
    this.db = createDatabase(dbPath);
  }

  findUserByEmail(email: string): DbUserRow | undefined {
    return this.db
      .prepare('SELECT * FROM users WHERE email = ? LIMIT 1')
      .get(email.trim().toLowerCase()) as unknown as DbUserRow | undefined;
  }

  findUserById(userId: string): DbUserRow | undefined {
    return this.db
      .prepare('SELECT * FROM users WHERE id = ? LIMIT 1')
      .get(userId) as unknown as DbUserRow | undefined;
  }

  async createUser(params: {
    email: string;
    password: string;
    recoveryVerifier: string;
    accountEnvelope: string;
    vaultEnvelope: string;
  }): Promise<DbUserRow> {
    const now = Date.now();
    const id = crypto.randomUUID();
    const normalizedEmail = params.email.trim().toLowerCase();
    const passwordHash = await hashSecretScrypt(params.password);
    const recoveryVerifierHash = await hashSecretScrypt(params.recoveryVerifier);

    this.db
      .prepare(
        `INSERT INTO users (
          id, email, password_hash, recovery_verifier_hash,
          account_envelope, vault_envelope, created_at, updated_at
        ) VALUES (?, ?, ?, ?, ?, ?, ?, ?)`
      )
      .run(
        id,
        normalizedEmail,
        passwordHash,
        recoveryVerifierHash,
        params.accountEnvelope,
        params.vaultEnvelope,
        now,
        now
      );

    return this.findUserById(id)!;
  }

  updateUserVault(params: {
    userId: string;
    vaultEnvelope: string;
    /** Validated JSON envelope; when omitted the stored account envelope is untouched (COALESCE). */
    accountEnvelope?: string;
    /**
     * Recheck digest preference (Stage 2.6 Wave B). Undefined = keep current.
     * Disabling clears both timestamp columns in the same UPDATE, so an opted-out
     * row can never match the scheduler's WHERE clause.
     */
    recheckAlertsEnabled?: boolean;
    /** Client-computed earliest due time (epoch ms) or null to clear. Undefined = keep current. */
    nextRecheckAt?: number | null;
  }): DbUserRow {
    const existing = this.findUserById(params.userId);
    if (!existing) {
      throw new Error('Account not found.');
    }

    const now = Date.now();
    const enabled = params.recheckAlertsEnabled ?? Boolean(existing.recheck_alerts_enabled);
    const next = enabled
      ? (params.nextRecheckAt !== undefined ? params.nextRecheckAt : existing.next_recheck_at)
      : null;

    this.db
      .prepare(
        `UPDATE users
         SET vault_envelope = ?,
             account_envelope = COALESCE(?, account_envelope), updated_at = ?,
             recheck_alerts_enabled = ?,
             next_recheck_at = ?,
             last_digest_sent_at = CASE WHEN ? = 0 THEN NULL ELSE last_digest_sent_at END
         WHERE id = ?`
      )
      .run(
        params.vaultEnvelope,
        params.accountEnvelope ?? null,
        now,
        enabled ? 1 : 0,
        next,
        enabled ? 1 : 0,
        params.userId
      );

    return this.findUserById(params.userId)!;
  }

  /**
   * Due opted-out-safe digest candidates: only rows whose flag is on, whose
   * client-provided timestamp is due, and whose cooldown has elapsed. Bounded
   * by `limit` so one tick can never scan the whole table.
   */
  listDueRecheckDigests(params: {
    now: number;
    cooldownMs: number;
    limit: number;
  }): Array<{ id: string; email: string; next_recheck_at: number }> {
    return this.db
      .prepare(
        `SELECT id, email, next_recheck_at FROM users
         WHERE recheck_alerts_enabled = 1
           AND next_recheck_at IS NOT NULL
           AND next_recheck_at <= ?
           AND (last_digest_sent_at IS NULL OR last_digest_sent_at <= ?)
         ORDER BY next_recheck_at ASC
         LIMIT ?`
      )
      .all(params.now, params.now - params.cooldownMs, params.limit) as Array<{
      id: string;
      email: string;
      next_recheck_at: number;
    }>;
  }

  /** Mark one user's digest as sent (per-user idempotency — called right after each send). */
  markRecheckDigestSent(userId: string, at: number): void {
    this.db
      .prepare('UPDATE users SET last_digest_sent_at = ? WHERE id = ?')
      .run(at, userId);
  }

  async updateUserPasswordAndEnvelopes(params: {
    userId: string;
    newPassword: string;
    accountEnvelope: string;
    vaultEnvelope: string;
  }): Promise<void> {
    const now = Date.now();
    const passwordHash = await hashSecretScrypt(params.newPassword);
    this.db
      .prepare(
        `UPDATE users
         SET password_hash = ?, account_envelope = ?, vault_envelope = ?, updated_at = ?
         WHERE id = ?`
      )
      .run(passwordHash, params.accountEnvelope, params.vaultEnvelope, now, params.userId);
  }

  async updateUserRecoveryAndEnvelopes(params: {
    userId: string;
    recoveryVerifier: string;
    accountEnvelope: string;
    vaultEnvelope: string;
  }): Promise<void> {
    const now = Date.now();
    const verifierHash = await hashSecretScrypt(params.recoveryVerifier);
    this.db
      .prepare(
        `UPDATE users
         SET recovery_verifier_hash = ?, account_envelope = ?, vault_envelope = ?, updated_at = ?
         WHERE id = ?`
      )
      .run(verifierHash, params.accountEnvelope, params.vaultEnvelope, now, params.userId);
  }

  /**
   * Deletes the account and then compacts the file so no deleted envelope survives in a
   * freed page or a WAL frame. `secure_delete` is already on (see createDatabase), so this
   * only has to flush the WAL and rewrite the file. Returns a receipt the user can keep:
   * a digest of the identifiers that were destroyed, carrying no personal data itself.
   */
  deleteUserAccount(userId: string): string {
    const row = this.db
      .prepare('SELECT account_envelope, vault_envelope FROM users WHERE id = ?')
      .get(userId) as { account_envelope: string; vault_envelope: string } | undefined;

    this.db.prepare('DELETE FROM users WHERE id = ?').run(userId);

    // Deletion has already committed; a compaction failure must be visible but must not
    // turn a successful deletion into an error response.
    try {
      this.db.exec('PRAGMA wal_checkpoint(TRUNCATE)');
      this.db.exec('VACUUM');
    } catch (error) {
      console.error('[GhostLedger] post-delete compaction failed:', (error as Error).message);
    }

    return crypto
      .createHash('sha256')
      .update(
        [userId, String(Date.now()), row?.account_envelope ?? '', row?.vault_envelope ?? ''].join('|')
      )
      .digest('hex');
  }

  /**
   * Content-addressed evidence upload. Idempotent by design: the same ciphertext for the
   * same user+sha is already there, so a retried sync is a no-op rather than a duplicate.
   */
  putEvidenceBlob(params: {
    userId: string;
    blobSha256: string;
    ivB64: string;
    ciphertextB64: string;
  }): void {
    this.db
      .prepare(
        `INSERT INTO evidence_blobs (user_id, blob_sha256, iv_b64, ciphertext_b64, created_at)
         VALUES (?, ?, ?, ?, ?)
         ON CONFLICT (user_id, blob_sha256) DO NOTHING`
      )
      .run(params.userId, params.blobSha256, params.ivB64, params.ciphertextB64, Date.now());
  }

  /** Scoped to the owner: another account's blob simply does not exist for this caller. */
  getEvidenceBlob(params: {
    userId: string;
    blobSha256: string;
  }): { iv_b64: string; ciphertext_b64: string } | undefined {
    return this.db
      .prepare(
        `SELECT iv_b64, ciphertext_b64 FROM evidence_blobs
         WHERE user_id = ? AND blob_sha256 = ?`
      )
      .get(params.userId, params.blobSha256) as
      | { iv_b64: string; ciphertext_b64: string }
      | undefined;
  }

  createSession(params: {
    userId: string;
    ipAddress: string;
    userAgent: string;
  }): { rawToken: string; csrfToken: string; expiresAt: number; sessionId: string } {
    const now = Date.now();
    const expiresAt = now + SESSION_TTL_MS;
    const rawToken = crypto.randomBytes(32).toString('hex');
    const tokenHash = sha256HexServer(rawToken);
    const csrfToken = crypto.randomBytes(32).toString('hex');
    const sessionId = crypto.randomUUID();

    // Opportunistic cleanup of expired sessions
    this.db.prepare('DELETE FROM sessions WHERE expires_at <= ?').run(now);

    this.db
      .prepare(
        `INSERT INTO sessions (id, token_hash, csrf_token, user_id, ip_address, user_agent, expires_at, created_at, last_seen_at)
         VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)`
      )
      .run(
        sessionId,
        tokenHash,
        csrfToken,
        params.userId,
        params.ipAddress,
        params.userAgent.slice(0, 240),
        expiresAt,
        now,
        now
      );

    return { rawToken, csrfToken, expiresAt, sessionId };
  }

  findValidSession(rawToken: string): { session: DbSessionRow; user: DbUserRow } | null {
    if (!rawToken || rawToken.length < 32) return null;
    const now = Date.now();
    const tokenHash = sha256HexServer(rawToken);
    const session = this.db
      .prepare('SELECT * FROM sessions WHERE token_hash = ? AND expires_at > ? LIMIT 1')
      .get(tokenHash, now) as unknown as DbSessionRow | undefined;
    if (!session) return null;

    const user = this.findUserById(session.user_id);
    if (!user) return null;

    this.db
      .prepare('UPDATE sessions SET last_seen_at = ? WHERE id = ?')
      .run(now, session.id);

    return { session, user };
  }

  deleteSessionByRawToken(rawToken: string): void {
    if (!rawToken) return;
    const tokenHash = sha256HexServer(rawToken);
    this.db.prepare('DELETE FROM sessions WHERE token_hash = ?').run(tokenHash);
  }

  deleteUserSessions(userId: string): void {
    this.db.prepare('DELETE FROM sessions WHERE user_id = ?').run(userId);
  }

  listSessions(userId: string): DbSessionRow[] {
    return this.db
      .prepare('SELECT * FROM sessions WHERE user_id = ? ORDER BY created_at DESC')
      .all(userId) as unknown as DbSessionRow[];
  }

  /** Scoped by user_id so a foreign session id simply does not exist (endpoint 404s). */
  deleteSessionById(userId: string, sessionId: string): boolean {
    const result = this.db
      .prepare('DELETE FROM sessions WHERE id = ? AND user_id = ?')
      .run(sessionId, userId);
    return Number(result.changes) > 0;
  }

  deleteOtherSessions(userId: string, keepSessionId: string): number {
    const result = this.db
      .prepare('DELETE FROM sessions WHERE user_id = ? AND id <> ?')
      .run(userId, keepSessionId);
    return Number(result.changes);
  }

  // --- MFA ------------------------------------------------------------------------------

  getMfaRecord(userId: string): DbMfaRow | undefined {
    return this.db.prepare('SELECT * FROM user_mfa WHERE user_id = ?').get(userId) as unknown as
      | DbMfaRow
      | undefined;
  }

  /**
   * Enroll (or re-enroll while still unverified). The `WHERE enabled_at IS NULL` guard means a
   * race cannot swap the secret out from under an already-enabled enrollment — the endpoint
   * also refuses with 409, this is the data-level backstop.
   */
  saveMfaSecret(userId: string, secretB64: string): void {
    this.db
      .prepare(
        `INSERT INTO user_mfa (user_id, secret_b64, enabled_at, created_at)
         VALUES (?, ?, NULL, ?)
         ON CONFLICT(user_id) DO UPDATE SET
           secret_b64 = excluded.secret_b64,
           enabled_at = NULL,
           created_at = excluded.created_at
         WHERE user_mfa.enabled_at IS NULL`
      )
      .run(userId, secretB64, Date.now());
  }

  /** P0-2 lazy migration: re-encrypt a stored seed on first read, unconditionally
   * (the value changed, the enrollment state did not — hence no enabled_at guard). */
  rewriteMfaSecret(userId: string, secretB64: string): void {
    this.db.prepare('UPDATE user_mfa SET secret_b64 = ? WHERE user_id = ?').run(secretB64, userId);
  }

  /** Flip enabled_at and mint the recovery-code set atomically; codes are hashed here. */
  enableMfa(userId: string, codeHashes: string[]): void {
    const now = Date.now();
    this.db.exec('BEGIN IMMEDIATE');
    try {
      this.db.prepare('UPDATE user_mfa SET enabled_at = ? WHERE user_id = ?').run(now, userId);
      this.db.prepare('DELETE FROM mfa_recovery_codes WHERE user_id = ?').run(userId);
      const insert = this.db.prepare(
        `INSERT INTO mfa_recovery_codes (id, user_id, code_hash, used_at, created_at)
         VALUES (?, ?, ?, NULL, ?)`
      );
      for (const hash of codeHashes) insert.run(crypto.randomUUID(), userId, hash, now);
      this.db.exec('COMMIT');
    } catch (err) {
      this.db.exec('ROLLBACK');
      throw err;
    }
  }

  disableMfa(userId: string): void {
    this.db.exec('BEGIN IMMEDIATE');
    try {
      this.db.prepare('DELETE FROM user_mfa WHERE user_id = ?').run(userId);
      this.db.prepare('DELETE FROM mfa_recovery_codes WHERE user_id = ?').run(userId);
      this.db.prepare('DELETE FROM mfa_challenges WHERE user_id = ?').run(userId);
      this.db.exec('COMMIT');
    } catch (err) {
      this.db.exec('ROLLBACK');
      throw err;
    }
  }

  createMfaChallenge(userId: string): { rawToken: string; expiresAt: number } {
    const now = Date.now();
    const expiresAt = now + MFA_CHALLENGE_TTL_MS;
    const rawToken = crypto.randomBytes(32).toString('hex');
    const tokenHash = sha256HexServer(rawToken);
    const id = crypto.randomUUID();

    this.db.exec('BEGIN IMMEDIATE');
    try {
      this.db
        .prepare('UPDATE mfa_challenges SET used_at = ? WHERE user_id = ? AND used_at IS NULL')
        .run(now, userId);
      this.db
        .prepare(
          `INSERT INTO mfa_challenges (id, user_id, token_hash, expires_at, used_at, created_at)
           VALUES (?, ?, ?, ?, NULL, ?)`
        )
        .run(id, userId, tokenHash, expiresAt, now);
      this.db.exec('COMMIT');
    } catch (err) {
      this.db.exec('ROLLBACK');
      throw err;
    }

    return { rawToken, expiresAt };
  }

  findValidMfaChallenge(
    rawToken: string
  ): { challenge: DbMfaChallengeRow; user: DbUserRow } | null {
    if (!rawToken || rawToken.length < 32) return null;
    const challenge = this.db
      .prepare('SELECT * FROM mfa_challenges WHERE token_hash = ? LIMIT 1')
      .get(sha256HexServer(rawToken)) as unknown as DbMfaChallengeRow | undefined;
    if (!challenge || challenge.used_at !== null || Date.now() >= challenge.expires_at) {
      return null;
    }
    const user = this.findUserById(challenge.user_id);
    if (!user) return null;
    return { challenge, user };
  }

  /** Single-use: the UPDATE only lands while used_at is still NULL, so a replay loses the race. */
  consumeMfaChallenge(challengeId: string): boolean {
    const result = this.db
      .prepare('UPDATE mfa_challenges SET used_at = ? WHERE id = ? AND used_at IS NULL')
      .run(Date.now(), challengeId);
    return Number(result.changes) > 0;
  }

  /**
   * Consume the challenge and exactly one unused recovery code in one transaction —
   * all-or-nothing, so a failed code never burns the challenge and vice versa.
   */
  consumeChallengeWithRecoveryCode(
    challengeId: string,
    userId: string,
    codeHash: string
  ): boolean {
    const now = Date.now();
    this.db.exec('BEGIN IMMEDIATE');
    try {
      const challengeUsed = this.db
        .prepare('UPDATE mfa_challenges SET used_at = ? WHERE id = ? AND used_at IS NULL')
        .run(now, challengeId);
      if (Number(challengeUsed.changes) === 0) {
        this.db.exec('ROLLBACK');
        return false;
      }
      const codeUsed = this.db
        .prepare(
          'UPDATE mfa_recovery_codes SET used_at = ? WHERE code_hash = ? AND user_id = ? AND used_at IS NULL'
        )
        .run(now, codeHash, userId);
      if (Number(codeUsed.changes) === 0) {
        this.db.exec('ROLLBACK');
        return false;
      }
      this.db.exec('COMMIT');
      return true;
    } catch (err) {
      this.db.exec('ROLLBACK');
      throw err;
    }
  }

  createPasswordResetToken(userId: string): {
    rawToken: string;
    expiresAt: number;
    ttlSeconds: number;
  } {
    const now = Date.now();
    const expiresAt = now + PASSWORD_RESET_TTL_MS;
    const rawToken = crypto.randomBytes(32).toString('hex');
    const tokenHash = sha256HexServer(rawToken);
    const id = crypto.randomUUID();

    this.db.exec('BEGIN IMMEDIATE');
    try {
      // Invalidate any prior unused tokens for this user
      this.db
        .prepare('UPDATE password_resets SET used_at = ? WHERE user_id = ? AND used_at IS NULL')
        .run(now, userId);

      this.db
        .prepare(
          `INSERT INTO password_resets (id, user_id, token_hash, expires_at, used_at, created_at)
           VALUES (?, ?, ?, ?, NULL, ?)`
        )
        .run(id, userId, tokenHash, expiresAt, now);

      this.db.exec('COMMIT');
    } catch (err) {
      this.db.exec('ROLLBACK');
      throw err;
    }

    return {
      rawToken,
      expiresAt,
      ttlSeconds: Math.floor(PASSWORD_RESET_TTL_MS / 1000),
    };
  }

  inspectPasswordResetToken(rawToken: string): {
    valid: boolean;
    reason?: 'invalid' | 'expired' | 'used';
    expiresAt?: number;
    remainingSeconds?: number;
    user?: DbUserRow;
  } {
    if (!rawToken || rawToken.length < 32) {
      return { valid: false, reason: 'invalid' };
    }
    const tokenHash = sha256HexServer(rawToken);
    const row = this.db
      .prepare('SELECT * FROM password_resets WHERE token_hash = ? LIMIT 1')
      .get(tokenHash) as unknown as DbPasswordResetRow | undefined;

    if (!row) {
      return { valid: false, reason: 'invalid' };
    }
    if (row.used_at !== null) {
      return { valid: false, reason: 'used' };
    }
    const now = Date.now();
    if (now >= row.expires_at) {
      return { valid: false, reason: 'expired', expiresAt: row.expires_at, remainingSeconds: 0 };
    }

    const user = this.findUserById(row.user_id);
    if (!user) {
      return { valid: false, reason: 'invalid' };
    }

    return {
      valid: true,
      expiresAt: row.expires_at,
      remainingSeconds: Math.max(0, Math.ceil((row.expires_at - now) / 1000)),
      user,
    };
  }

  async consumePasswordResetToken(params: {
    rawToken: string;
    newPassword: string;
    accountEnvelope: string;
    vaultEnvelope: string;
  }): Promise<DbUserRow> {
    const now = Date.now();
    const tokenHash = sha256HexServer(params.rawToken);
    // Hash the new password before BEGIN IMMEDIATE: an await inside the transaction would let
    // other requests interleave statements with it open. The recovery verifier was already
    // matched against its stored hash by the caller and is never rewritten here.
    const newPasswordHash = await hashSecretScrypt(params.newPassword);

    this.db.exec('BEGIN IMMEDIATE');
    try {
      const row = this.db
        .prepare('SELECT * FROM password_resets WHERE token_hash = ? LIMIT 1')
        .get(tokenHash) as unknown as DbPasswordResetRow | undefined;

      if (!row || row.used_at !== null || now >= row.expires_at) {
        this.db.exec('ROLLBACK');
        throw new Error(
          'This password reset link is invalid, already used, or expired after the 15-minute limit.'
        );
      }

      const consumeResult = this.db
        .prepare(
          'UPDATE password_resets SET used_at = ? WHERE id = ? AND used_at IS NULL'
        )
        .run(now, row.id);

      if (consumeResult.changes !== 1) {
        this.db.exec('ROLLBACK');
        throw new Error('This password reset link has already been used.');
      }

      this.db
        .prepare(
          `UPDATE users
           SET password_hash = ?, account_envelope = ?, vault_envelope = ?, updated_at = ?
           WHERE id = ?`
        )
        .run(
          newPasswordHash,
          params.accountEnvelope,
          params.vaultEnvelope,
          now,
          row.user_id
        );

      // Revoke all previous sessions on password reset
      this.db.prepare('DELETE FROM sessions WHERE user_id = ?').run(row.user_id);

      this.db.exec('COMMIT');
      return this.findUserById(row.user_id)!;
    } catch (err) {
      try {
        this.db.exec('ROLLBACK');
      } catch {
        // Ignore if already rolled back
      }
      throw err;
    }
  }

  /**
   * Bounded security log: drop rows past the retention window, then enforce
   * per-class row caps — the newest `maxRows` attributed rows (user_id NOT
   * NULL) and the newest `anonMax` anonymous rows — so a flood of anonymous
   * probes cannot evict the attributed audit trail through the shared cap.
   * Total rows stay bounded by maxRows + anonMax. Both predicates run on every
   * log call like the single cap did; idx_security_events_ts keeps the
   * retention delete index-backed.
   */
  pruneSecurityEvents(
    now: number,
    maxRows = SECURITY_EVENT_MAX_ROWS,
    anonMax = SECURITY_EVENT_ANON_MAX_ROWS
  ): void {
    this.db
      .prepare('DELETE FROM security_events WHERE created_at < ?')
      .run(now - SECURITY_EVENT_RETENTION_MS);
    if (maxRows > 0) {
      this.db
        .prepare(
          `DELETE FROM security_events
           WHERE user_id IS NOT NULL AND id NOT IN (
             SELECT id FROM security_events WHERE user_id IS NOT NULL
             ORDER BY created_at DESC LIMIT ?
           )`
        )
        .run(maxRows);
    }
    if (anonMax > 0) {
      this.db
        .prepare(
          `DELETE FROM security_events
           WHERE user_id IS NULL AND id NOT IN (
             SELECT id FROM security_events WHERE user_id IS NULL
             ORDER BY created_at DESC LIMIT ?
           )`
        )
        .run(anonMax);
    }
  }

  logSecurityEvent(params: {
    userId?: string | null;
    eventType: string;
    severity: SecuritySeverity;
    ipAddress: string;
    userAgent: string;
    summary: string;
  }): void {
    const now = Date.now();
    this.pruneSecurityEvents(now);
    this.db
      .prepare(
        `INSERT INTO security_events (id, user_id, event_type, severity, ip_address, user_agent, summary, created_at)
         VALUES (?, ?, ?, ?, ?, ?, ?, ?)`
      )
      .run(
        crypto.randomUUID(),
        params.userId ?? null,
        params.eventType,
        params.severity,
        params.ipAddress.slice(0, 64),
        params.userAgent.slice(0, 200),
        params.summary.slice(0, 300),
        now
      );
  }

  getSecurityEventsForUser(userId: string, limit = 25): DbSecurityEventRow[] {
    return this.db
      .prepare(
        `SELECT id, user_id, event_type, severity, ip_address, user_agent, summary, created_at
         FROM security_events
         WHERE user_id = ?
         ORDER BY created_at DESC
         LIMIT ?`
      )
      .all(userId, limit) as unknown as DbSecurityEventRow[];
  }

  getBlockedProbeCountLast24h(): number {
    const cutoff = Date.now() - 24 * 60 * 60 * 1000;
    const row = this.db
      .prepare(
        `SELECT COUNT(*) as total
         FROM security_events
         WHERE user_id IS NULL AND created_at >= ?`
      )
      .get(cutoff) as { total: number } | undefined;
    return Number(row?.total ?? 0);
  }
}
