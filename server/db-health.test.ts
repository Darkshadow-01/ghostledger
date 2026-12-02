import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { describe, it } from 'node:test';
import { readDbHealth } from './db-health.ts';

function tempDb(): string {
  const dir = fs.mkdtempSync(path.join('/tmp/opencode', 'gl-dbhealth-'));
  return path.join(dir, 'test.db');
}

describe('readDbHealth', () => {
  it('reports zero for a database that does not exist yet', () => {
    assert.deepEqual(readDbHealth(tempDb()), { db_bytes: 0, wal_bytes: 0, alerts: [] });
  });

  it('sums the database and its WAL without reading contents', () => {
    const dbPath = tempDb();
    fs.writeFileSync(dbPath, Buffer.alloc(100));
    fs.writeFileSync(`${dbPath}-wal`, Buffer.alloc(40));
    assert.deepEqual(readDbHealth(dbPath), { db_bytes: 100, wal_bytes: 40, alerts: [] });
  });

  it('alerts when the WAL or database exceeds its limit', () => {
    const dbPath = tempDb();
    fs.writeFileSync(dbPath, Buffer.alloc(64));
    fs.writeFileSync(`${dbPath}-wal`, Buffer.alloc(64));
    const health = readDbHealth(dbPath, { dbBytes: 10, walBytes: 10 });
    assert.equal(health.alerts.length, 2);
    assert.match(health.alerts.join(' '), /WAL is 0 MB/);
    assert.match(health.alerts.join(' '), /Database is 0 MB/);
  });
});
