import assert from 'node:assert/strict';
import { after, describe, it } from 'node:test';
import fs from 'node:fs';
import path from 'node:path';
import { DatabaseSync } from 'node:sqlite';
import {
  createDatabase,
  runMigrations,
  GhostLedgerStore,
  LATEST_SCHEMA_VERSION,
  SCHEMA_MIGRATIONS,
  type SchemaMigration,
} from './db.ts';

const dir = path.join('/tmp/opencode', `gl-migrations-${process.pid}`);
after(() => fs.rmSync(dir, { recursive: true, force: true }));

let counter = 0;
const freshPath = (): string => path.join(dir, `db${counter++}.db`);

function userVersion(db: DatabaseSync): number {
  const row = db.prepare('PRAGMA user_version').get() as { user_version: number };
  return row.user_version;
}

function tableNames(db: DatabaseSync): string[] {
  const rows = db
    .prepare("SELECT name FROM sqlite_master WHERE type = 'table'")
    .all() as Array<{ name: string }>;
  return rows.map((r) => r.name);
}

function columnNames(db: DatabaseSync): string[] {
  const rows = db.prepare('PRAGMA table_info(users)').all() as Array<{ name: string }>;
  return rows.map((r) => r.name);
}

/** Build a database stuck at schema v1 with one user row carrying plaintext PII. */
function seedV1User(
  dbPath: string,
  pii: { first: string; last: string; city: string; state: string }
): void {
  const db = new DatabaseSync(dbPath);
  db.exec('PRAGMA journal_mode = WAL');
  runMigrations(db, SCHEMA_MIGRATIONS.slice(0, 1));
  // v1's CREATE no longer declares these columns (a fresh install never creates them);
  // a database that was actually at v1 did, so recreate the historical shape here.
  for (const column of ['first_name', 'last_name', 'city', 'state']) {
    db.exec(`ALTER TABLE users ADD COLUMN ${column} TEXT NOT NULL DEFAULT ''`);
  }
  db.prepare(
    `INSERT INTO users (
      id, email, password_hash, recovery_verifier_hash,
      first_name, last_name, city, state,
      account_envelope, vault_envelope, created_at, updated_at
    ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`
  ).run(
    'u1',
    'ada@example.test',
    'PH'.repeat(32),
    'RH'.repeat(32),
    pii.first,
    pii.last,
    pii.city,
    pii.state,
    '{"schema_version":5,"marker":"ACCOUNT"}',
    '{"schema_version":5,"marker":"VAULT"}',
    1,
    1
  );
  assert.equal(userVersion(db), 1, 'seed must be at v1 before the migration under test');
  db.close();
}

/** True when the raw database bytes (main/WAL/SHM) still contain the needle. */
function rawFileContains(dbPath: string, needle: string): boolean {
  const buf = Buffer.from(needle, 'utf8');
  for (const suffix of ['', '-wal', '-shm']) {
    const file = dbPath + suffix;
    if (fs.existsSync(file) && fs.readFileSync(file).includes(buf)) return true;
  }
  return false;
}

describe('versioned schema migrations (PRAGMA user_version)', () => {
  it('stamps a brand-new database at the latest version with every table', () => {
    const db = createDatabase(freshPath());
    assert.equal(userVersion(db), LATEST_SCHEMA_VERSION);
    for (const name of ['users', 'sessions', 'password_resets', 'security_events']) {
      assert.ok(tableNames(db).includes(name), `missing table: ${name}`);
    }
    db.close();
  });

  it('adopts a pre-versioning database (user_version 0) without losing rows', () => {
    const p = freshPath();
    const legacy = new DatabaseSync(p);
    legacy.exec(`CREATE TABLE users (id TEXT PRIMARY KEY, email TEXT NOT NULL)`);
    legacy.exec(`INSERT INTO users (id, email) VALUES ('u1', 'legacy@example.test')`);
    legacy.close();

    const db = createDatabase(p);
    assert.equal(userVersion(db), LATEST_SCHEMA_VERSION, 'legacy DB must be stamped');
    const row = db.prepare('SELECT id FROM users WHERE id = ?').get('u1') as
      | { id: string }
      | undefined;
    assert.equal(row?.id, 'u1', 'pre-existing rows must survive adoption');
    assert.ok(tableNames(db).includes('sessions'), 'missing tables must be added');
    db.close();
  });

  it('rolls a failing migration back completely and keeps the old version', () => {
    const db = createDatabase(freshPath());
    const before = userVersion(db);
    const failing: SchemaMigration[] = [
      {
        version: before + 1,
        name: 'partial-then-fail',
        up(d) {
          d.exec('CREATE TABLE half_done (x TEXT)');
          d.exec('INSERT INTO no_such_table VALUES (1)');
        },
      },
      {
        version: before + 2,
        name: 'never-reached',
        up(d) {
          d.exec('CREATE TABLE never_reached (x TEXT)');
        },
      },
    ];

    assert.throws(() => runMigrations(db, failing), /rolled back/i);
    assert.equal(userVersion(db), before, 'user_version must not advance on failure');
    assert.ok(!tableNames(db).includes('half_done'), 'partial DDL must be rolled back');
    assert.ok(!tableNames(db).includes('never_reached'), 'later migrations must not run');
    db.close();
  });

  it('resumes after a failure and is idempotent once applied', () => {
    const db = createDatabase(freshPath());
    const before = userVersion(db);
    const failing: SchemaMigration[] = [
      {
        version: before + 1,
        name: 'broken-then-fixed',
        up(d) {
          d.exec('CREATE TABLE flags (x TEXT)');
          d.exec('SELECT from_missing_table');
        },
      },
    ];
    assert.throws(() => runMigrations(db, failing), /rolled back/i);

    const fixed: SchemaMigration[] = [
      {
        version: before + 1,
        name: 'broken-then-fixed',
        up(d) {
          d.exec('CREATE TABLE flags (x TEXT)');
        },
      },
    ];
    runMigrations(db, fixed);
    assert.equal(userVersion(db), before + 1);
    assert.ok(tableNames(db).includes('flags'));

    runMigrations(db, fixed); // second boot: no-op
    assert.equal(userVersion(db), before + 1, 're-running must not bump the version');
    db.close();
  });
});

describe('migration v2: zero-knowledge identity (drops server-side PII columns)', () => {
  const PII = { first: 'Givenname', last: 'Familyname', city: 'Metropolis', state: 'QX' };

  it('aborts and rolls back when server PII cannot be proven mirrored in the encrypted vault', () => {
    const p = freshPath();
    seedV1User(p, PII);

    assert.throws(
      () => createDatabase(p),
      /GL_ALLOW_UNVERIFIED_PII_DROP/,
      'the abort must name the explicit override an operator has to choose'
    );

    const db = new DatabaseSync(p, { readOnly: true });
    assert.equal(userVersion(db), 1, 'a blocked migration must not stamp v2');
    for (const col of ['first_name', 'last_name', 'city', 'state']) {
      assert.ok(columnNames(db).includes(col), `rollback must keep ${col}`);
    }
    const row = db.prepare('SELECT first_name FROM users WHERE id = ?').get('u1') as {
      first_name: string;
    };
    assert.equal(row.first_name, PII.first, 'blocked migration must not destroy the data');
    db.close();
    assert.ok(rawFileContains(p, PII.city), 'no bytes may be erased while aborting');
  });

  it('drops the columns, stamps v2, and leaves zero plaintext PII bytes — only under the override', () => {
    const p = freshPath();
    seedV1User(p, PII);

    process.env.GL_ALLOW_UNVERIFIED_PII_DROP = 'true';
    let db: DatabaseSync;
    try {
      db = createDatabase(p);
      assert.equal(userVersion(db), LATEST_SCHEMA_VERSION);
      assert.ok(
        LATEST_SCHEMA_VERSION >= 2,
        'the PII-drop migration (v2) must be part of the chain'
      );
      for (const col of ['first_name', 'last_name', 'city', 'state']) {
        assert.ok(!columnNames(db).includes(col), `${col} must be gone`);
      }
      // Credentials and envelopes must survive byte-for-byte: the account still signs in.
      const row = db.prepare('SELECT * FROM users WHERE id = ?').get('u1') as Record<string, unknown>;
      assert.equal(row.password_hash, 'PH'.repeat(32));
      assert.equal(row.recovery_verifier_hash, 'RH'.repeat(32));
      assert.equal(row.account_envelope, '{"schema_version":5,"marker":"ACCOUNT"}');
      assert.equal(row.vault_envelope, '{"schema_version":5,"marker":"VAULT"}');
      db.exec('PRAGMA wal_checkpoint(TRUNCATE)');
      db.close();
    } finally {
      delete process.env.GL_ALLOW_UNVERIFIED_PII_DROP;
    }

    for (const needle of [PII.first, PII.last, PII.city, PII.state]) {
      assert.ok(!rawFileContains(p, needle), `"${needle}" still present in raw DB bytes`);
    }
  });

  it('migrates silently when every PII column is already empty (no override needed)', () => {
    const p = freshPath();
    seedV1User(p, { first: '', last: '', city: '', state: '' });

    const db = createDatabase(p);
    assert.equal(userVersion(db), LATEST_SCHEMA_VERSION);
    assert.ok(!columnNames(db).includes('first_name'));
    db.close();
  });

  it('creates new rows without any PII column at all', async () => {
    const p = freshPath();
    const db = createDatabase(p);
    assert.deepEqual(
      columnNames(db).sort(),
      [
        'account_envelope',
        'created_at',
        'email',
        'id',
        'last_digest_sent_at',
        'next_recheck_at',
        'password_hash',
        'recheck_alerts_enabled',
        'recovery_verifier_hash',
        'updated_at',
        'vault_envelope',
      ],
      'users table must expose no plaintext PII column'
    );
    db.close();

    const store = new GhostLedgerStore(p);
    const user = await store.createUser({
      email: `v2-row-${process.pid}@example.test`,
      password: 'correct-horse-battery',
      recoveryVerifier: 'R'.repeat(43),
      accountEnvelope: '{"schema_version":5}',
      vaultEnvelope: '{"schema_version":5}',
    });
    assert.deepEqual(
      Object.keys(user).sort(),
      [
        'account_envelope',
        'created_at',
        'email',
        'id',
        'last_digest_sent_at',
        'next_recheck_at',
        'password_hash',
        'recheck_alerts_enabled',
        'recovery_verifier_hash',
        'updated_at',
        'vault_envelope',
      ],
      'a created row must carry no PII field'
    );
  });
});

describe('migration v4: recheck-digest-alerts', () => {
  it('adds the three scheduling columns with opt-out defaults on a seeded v1 user', () => {
    const p = freshPath();
    // Empty plaintext PII: v2's mirror verification passes without the env override.
    seedV1User(p, { first: '', last: '', city: '', state: '' });

    const db = createDatabase(p);
    assert.equal(userVersion(db), LATEST_SCHEMA_VERSION, 'latest version must be stamped');
    assert.ok(LATEST_SCHEMA_VERSION >= 4, 'recheck-digest-alerts is schema v4');

    const cols = columnNames(db);
    for (const c of ['recheck_alerts_enabled', 'next_recheck_at', 'last_digest_sent_at']) {
      assert.ok(cols.includes(c), `missing column: ${c}`);
    }

    const row = db
      .prepare(
        'SELECT recheck_alerts_enabled, next_recheck_at, last_digest_sent_at FROM users WHERE id = ?'
      )
      .get('u1') as {
      recheck_alerts_enabled: number;
      next_recheck_at: number | null;
      last_digest_sent_at: number | null;
    };
    assert.equal(row.recheck_alerts_enabled, 0, 'digests are opt-in (default off)');
    assert.equal(row.next_recheck_at, null, 'no timestamp by default');
    assert.equal(row.last_digest_sent_at, null, 'never sent by default');
    db.close();
  });
});
