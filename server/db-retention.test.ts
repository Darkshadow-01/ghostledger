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

function seedEvent(db: ReturnType<typeof createDatabase>, createdAt: number): void {
  db.prepare(
    `INSERT INTO security_events (id, user_id, event_type, severity, ip_address, user_agent, summary, created_at)
     VALUES (?, NULL, 'probe_blocked', 'warning', '198.51.100.7', 'ua', 'summary', ?)`
  ).run(crypto.randomUUID(), createdAt);
}

function countEvents(db: ReturnType<typeof createDatabase>, where: string, arg: number): number {
  return (
    db.prepare(`SELECT COUNT(*) AS n FROM security_events WHERE ${where}`).get(arg) as {
      n: number;
    }
  ).n;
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

    store.pruneSecurityEvents(now, 2);

    const total = (raw.prepare('SELECT COUNT(*) AS n FROM security_events').get() as { n: number })
      .n;
    assert.equal(total, 2, 'only the newest maxRows events should survive');
    assert.equal(
      countEvents(raw, 'created_at >= ?', now + 3),
      2,
      'the newest rows are the ones kept'
    );
  });
});
