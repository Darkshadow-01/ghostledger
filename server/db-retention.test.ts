import assert from 'node:assert/strict';
import { after, describe, it } from 'node:test';
import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import { createDatabase, GhostLedgerStore } from './db.ts';

const DAY = 24 * 60 * 60 * 1000;
const dir = path.join('/tmp/opencode', `gl-retention-${process.pid}`);
const dbPath = path.join(dir, 'test.db');

after(() => fs.rmSync(dir, { recursive: true, force: true }));

function seedEvent(db: ReturnType<typeof createDatabase>, createdAt: number, userId: string | null = null): void {
  db.prepare(
    `INSERT INTO security_events (id, user_id, event_type, severity, ip_address, user_agent, summary, created_at)
     VALUES (?, ?, 'probe_blocked', 'warning', '198.51.100.7', 'ua', 'summary', ?)`
  ).run(crypto.randomUUID(), userId, createdAt);
}

function countEvents(db: ReturnType<typeof createDatabase>, where: string, arg: number): number {
  return (
    db.prepare(`SELECT COUNT(*) AS n FROM security_events WHERE ${where}`).get(arg) as {
      n: number;
    }
  ).n;
}

/** Minimal attributed row: security_events.user_id enforces a real users row. */
function seedUser(db: ReturnType<typeof createDatabase>, id: string): void {
  db.prepare(
    `INSERT INTO users (id, email, password_hash, recovery_verifier_hash, account_envelope, vault_envelope, created_at, updated_at)
     VALUES (?, ?, 'PH', 'RH', '{}', '{}', 0, 0)`
  ).run(id, `${id}@example.test`);
}

describe('security_events retention', () => {
  it('prunes events older than the retention window when logging', () => {
    const store = new GhostLedgerStore(dbPath);
    const raw = createDatabase(dbPath);
    const now = Date.now();

    seedEvent(raw, now - 100 * DAY); // stale: must go
    seedEvent(raw, now - 60 * DAY); // inside window: must stay

    store.logSecurityEvent({
      eventType: 'probe_blocked',
      severity: 'warning',
      ipAddress: '198.51.100.9',
      userAgent: 'ua',
      summary: 'newest event',
    });

    assert.equal(
      countEvents(raw, 'created_at < ?', now - 90 * DAY),
      0,
      'stale security events should be pruned'
    );
    assert.equal(
      countEvents(raw, 'created_at >= ?', now - 60 * DAY),
      2,
      'recent security events must be kept'
    );
  });

  it('enforces the row cap, keeping the newest events', () => {
    const store = new GhostLedgerStore(dbPath);
    const raw = createDatabase(dbPath);
    const now = Date.now();

    for (let i = 0; i < 5; i++) {
      seedEvent(raw, now + i); // oldest first
    }

    // budgets are per-class now: 2 attributed + 2 anonymous of the 5 seeded
    store.pruneSecurityEvents(now, 2, 2);

    const total = (raw.prepare('SELECT COUNT(*) AS n FROM security_events').get() as { n: number })
      .n;
    assert.equal(total, 2, 'only the newest maxRows events should survive');
    assert.equal(
      countEvents(raw, 'created_at >= ?', now + 3),
      2,
      'the newest rows are the ones kept'
    );
  });

  it('an anonymous flood cannot evict attributed audit rows (P0-4)', () => {
    const store = new GhostLedgerStore(dbPath);
    const raw = createDatabase(dbPath);
    const now = Date.now();
    raw.exec('DELETE FROM security_events'); // this test owns the table

    // attributed audit rows land first, then a newer flood of anonymous probes
    const userId = crypto.randomUUID();
    seedUser(raw, userId);
    seedEvent(raw, now - 100, userId);
    seedEvent(raw, now - 50, userId);
    for (let i = 0; i < 5; i++) seedEvent(raw, now + i);

    // maxRows=2 (attributed budget); anonymous rows keep their own default budget
    store.pruneSecurityEvents(now, 2);

    const attributed = (
      raw.prepare('SELECT COUNT(*) AS n FROM security_events WHERE user_id IS NOT NULL').get() as {
        n: number;
      }
    ).n;
    assert.equal(attributed, 2, 'an anonymous flood must not evict attributed audit rows');
    const total = (raw.prepare('SELECT COUNT(*) AS n FROM security_events').get() as { n: number })
      .n;
    assert.equal(total, 7, 'under-budget rows of both classes must survive');
  });
});

describe('account erasure', () => {
  it('never creates the retired plaintext identity columns', () => {
    const file = path.join(dir, 'fresh-schema.db');
    const db = createDatabase(file);
    const columns = (db.prepare('PRAGMA table_info(users)').all() as Array<{ name: string }>).map(
      (row) => row.name
    );
    db.close();
    for (const retired of ['first_name', 'last_name', 'city', 'state']) {
      assert.ok(
        !columns.includes(retired),
        `fresh databases must not declare the retired plaintext column "${retired}"`
      );
    }
  });

  it('leaves no envelope bytes in the database, WAL or SHM after deletion', () => {
    const file = path.join(dir, 'erase.db');
    const store = new GhostLedgerStore(file);
    const marker = `MARKER-${crypto.randomBytes(16).toString('hex')}`;
    const envelope = JSON.stringify({ ciphertext_b64: marker });

    const raw = createDatabase(file);
    raw
      .prepare(
        `INSERT INTO users (id, email, password_hash, recovery_verifier_hash, account_envelope, vault_envelope, created_at, updated_at)
         VALUES ('u-erase', 'erase@example.test', 'PH', 'RH', ?, ?, 0, 0)`
      )
      .run(envelope, envelope);
    raw.close();

    const receipt = store.deleteUserAccount('u-erase');
    assert.match(receipt, /^[0-9a-f]{64}$/, 'deletion must return a sha256 receipt');

    for (const suffix of ['', '-wal', '-shm']) {
      const candidate = `${file}${suffix}`;
      if (!fs.existsSync(candidate)) continue;
      assert.equal(
        fs.readFileSync(candidate).includes(Buffer.from(marker)),
        false,
        `deleted envelope survived in ${path.basename(candidate)}`
      );
    }
  });
});
