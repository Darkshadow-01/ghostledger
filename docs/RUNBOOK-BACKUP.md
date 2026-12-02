# Backup and restore runbook

GhostLedger keeps one SQLite database. The vault payloads inside it are
AES-256-GCM ciphertext, but the file also holds account emails, scrypt hashes and
session rows. **Treat a backup as sensitive personal data**: encrypt it before it
leaves the host.

## What to back up

| Path | Contents | Notes |
|---|---|---|
| `$GL_DB_PATH` (default `.data/ghostledger.db`) | accounts, encrypted vaults, audit chain | required |
| `$GL_DB_PATH-wal` | recent commits not yet checkpointed | folded in by the snapshot below |
| `$GL_DB_PATH-shm` | shared-memory index | never copy on its own |

Session secrets and mail credentials live in the environment, not the database.
Back those up in your secret manager separately.

## Snapshot (online, no downtime)

SQLite's backup API produces a consistent copy while the server keeps writing.
Never copy the `.db` file with `cp` while the server is running.

```bash
# 1. Checkpoint so the WAL is short and the copy is cheap.
sqlite3 "$GL_DB_PATH" 'PRAGMA wal_checkpoint(TRUNCATE);'

# 2. Consistent online snapshot.
sqlite3 "$GL_DB_PATH" ".backup '/var/backups/ghostledger-$(date +%F).db'"

# 3. Encrypt before it leaves the host (age shown; gpg works too).
age -r "$BACKUP_RECIPIENT" -o /var/backups/ghostledger-$(date +%F).db.age \
  /var/backups/ghostledger-$(date +%F).db
shred -u /var/backups/ghostledger-$(date +%F).db

# 4. Record the digest next to the archive.
sha256sum /var/backups/ghostledger-$(date +%F).db.age >> /var/backups/SHA256SUMS
```

Retention suggestion: 7 daily, 4 weekly, 3 monthly. The database only shrinks
through retention and `VACUUM`, so a monthly `VACUUM` after the snapshot keeps
growth honest.

## Health signals

`GET /api/health` reports `db.dbBytes`, `db.walBytes` and `db.alerts`. A warning
is also written to the security log (`db_health_warning`) when:

- the WAL exceeds 64 MB — checkpoints are not keeping up;
- the database exceeds 512 MB — review retention, then run `VACUUM`.

Alert on `alerts > 0` for two consecutive checks, and on any failed backup job.

## Restore drill (run quarterly)

Restore into a scratch directory; never overwrite production to test.

```bash
# 1. Decrypt and verify.
age -d -i "$BACKUP_IDENTITY" -o /tmp/gl-restore.db "$ARCHIVE"
sha256sum -c /var/backups/SHA256SUMS

# 2. Integrity check before the app sees it.
sqlite3 /tmp/gl-restore.db 'PRAGMA integrity_check;'   # expect: ok

# 3. Boot against the copy on a spare port.
GL_DB_PATH=/tmp/gl-restore.db PORT=8799 npm start

# 4. Prove the vault still opens: sign in with a known test account and confirm
#    the audit chain verifies in Proof. Then delete the scratch database.
```

Record the date, backup age at restore, and the verifying account in the ops log.
A backup that has never been restored is a hypothesis, not a backup.

## Schema migrations and the PII guard

The v2 migration aborts if a legacy vault still contains plaintext PII. That is
intentional. Before upgrading a copy of an old database:

1. Snapshot and verify it (above).
2. Start the app once and complete the PII drop through the UI, **or** set
   `GL_ALLOW_UNVERIFIED_PII_DROP=true` for a single boot if you accept that the
   plaintext is discarded without per-user confirmation.
3. Unset the flag and confirm `PRAGMA user_version` advanced.

Never leave `GL_ALLOW_UNVERIFIED_PII_DROP` set in a service unit.

## Recovery objectives

- RPO: one snapshot interval (daily by default).
- RTO: decrypt + integrity check + boot ≈ 10 minutes for a database under 1 GB.
- Lost session secret: every session is invalidated; users sign in again. Vaults
  are unaffected because their keys never touch the server.
