import fs from 'node:fs';

export interface DbHealth {
  db_bytes: number;
  wal_bytes: number;
  alerts: string[];
}

export interface DbHealthLimits {
  dbBytes: number;
  walBytes: number;
}

const DEFAULT_LIMITS: DbHealthLimits = {
  dbBytes: 512 * 1024 * 1024,
  walBytes: 64 * 1024 * 1024,
};

function sizeOf(file: string): number {
  try {
    return fs.statSync(file).size;
  } catch {
    return 0;
  }
}

/**
 * Size-only health check: the DB path is configuration, never user data, and the
 * result contains two integers. A growing WAL means checkpoints are not keeping
 * up; a large DB is the signal to run the backup/compact drill in the runbook.
 */
export function readDbHealth(dbPath: string, limits: DbHealthLimits = DEFAULT_LIMITS): DbHealth {
  const db_bytes = sizeOf(dbPath);
  const wal_bytes = sizeOf(`${dbPath}-wal`);
  const alerts: string[] = [];
  if (wal_bytes > limits.walBytes) {
    alerts.push(
      `WAL is ${Math.round(wal_bytes / 1024 / 1024)} MB (limit ${Math.round(limits.walBytes / 1024 / 1024)} MB); checkpoint or back up.`
    );
  }
  if (db_bytes > limits.dbBytes) {
    alerts.push(
      `Database is ${Math.round(db_bytes / 1024 / 1024)} MB (limit ${Math.round(limits.dbBytes / 1024 / 1024)} MB); review retention and back up.`
    );
  }
  return { db_bytes, wal_bytes, alerts };
}
