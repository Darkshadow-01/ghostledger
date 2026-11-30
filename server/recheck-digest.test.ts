/**
 * Stage 2.6 Wave B — opt-in zero-PII recheck digest scheduler.
 *
 * Zero-knowledge boundary under test: the scheduler only ever sees a boolean and
 * two integer timestamps per row. The captured MailMessage must be a fixed
 * string to the account's own address — no broker ids, no names, no counts, no
 * profile data, ever.
 */
import assert from 'node:assert/strict';
import { after, describe, it } from 'node:test';
import fs from 'node:fs';
import path from 'node:path';
import { DatabaseSync } from 'node:sqlite';
import { GhostLedgerStore, createDatabase } from './db.ts';
import type { MailMessage, Mailer } from './mailer.ts';
import { RECHECK_DIGEST_SUBJECT, dispatchDueRecheckDigests } from './scheduler.ts';

const dir = path.join('/tmp/opencode', `gl-recheck-${process.pid}`);
after(() => fs.rmSync(dir, { recursive: true, force: true }));

let counter = 0;
const freshPath = (): string => path.join(dir, `db${counter++}.db`);

const PAST = 1_700_000_000_000;
const FUTURE = 4_000_000_000_000;

class FakeMailer implements Mailer {
  sent: MailMessage[] = [];
  failFor = new Set<string>();
  async send(msg: MailMessage): Promise<void> {
    if (this.failFor.has(msg.to)) throw new Error('transport down');
    this.sent.push(msg);
  }
}

/** Raw seed: the scheduler must be correct even for hand-crafted row states. */
function seedUser(
  dbPath: string,
  params: { id: string; email: string; enabled: number; next: number | null; lastSent?: number | null }
): void {
  const db = new DatabaseSync(dbPath);
  db.prepare(
    `INSERT INTO users (
       id, email, password_hash, recovery_verifier_hash,
       account_envelope, vault_envelope, created_at, updated_at,
       recheck_alerts_enabled, next_recheck_at, last_digest_sent_at
     ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`
  ).run(
    params.id,
    params.email,
    'PH'.repeat(32),
    'RH'.repeat(32),
    '{}',
    '{}',
    1,
    1,
    params.enabled,
    params.next,
    params.lastSent ?? null
  );
  db.close();
}

function digestSentAt(dbPath: string, id: string): number | null {
  const db = new DatabaseSync(dbPath, { readOnly: true });
  const row = db.prepare('SELECT last_digest_sent_at FROM users WHERE id = ?').get(id) as {
    last_digest_sent_at: number | null;
  };
  db.close();
  return row.last_digest_sent_at;
}

describe('dispatchDueRecheckDigests (zero-PII, opt-in, idempotent)', () => {
  it('opt-out sends nothing even when a stale past timestamp lingers', async () => {
    const p = freshPath();
    createDatabase(p);
    seedUser(p, { id: 'u1', email: 'optout@example.test', enabled: 0, next: PAST });

    const mailer = new FakeMailer();
    const store = new GhostLedgerStore(p);
    const result = await dispatchDueRecheckDigests({ store, mailer, now: PAST + 60_000 });

    assert.equal(result.sent, 0, 'an opted-out user must never be mailed');
    assert.equal(mailer.sent.length, 0);
  });

  it('a due timestamp sends exactly once (24h cooldown), future timestamps send nothing', async () => {
    const p = freshPath();
    createDatabase(p);
    seedUser(p, { id: 'u1', email: 'due@example.test', enabled: 1, next: PAST });
    seedUser(p, { id: 'u2', email: 'future@example.test', enabled: 1, next: FUTURE });

    const mailer = new FakeMailer();
    const store = new GhostLedgerStore(p);

    const first = await dispatchDueRecheckDigests({ store, mailer, now: PAST + 60_000 });
    assert.equal(first.sent, 1, 'only the due user is mailed');
    assert.equal(mailer.sent.length, 1);

    // Idempotent: an immediate re-run inside the cooldown window sends nothing.
    const second = await dispatchDueRecheckDigests({ store, mailer, now: PAST + 60_000 });
    assert.equal(second.sent, 0, 'cooldown must suppress a duplicate digest');

    // After the cooldown the same due timestamp fires again (recheck still due).
    const third = await dispatchDueRecheckDigests({
      store,
      mailer,
      now: PAST + 60_000 + 86_400_000,
    });
    assert.equal(third.sent, 1, 'cooldown expiry re-arms the digest');

    // The future user is never mailed while their timestamp is ahead of `now`.
    assert.equal(
      mailer.sent.filter((m) => m.to === 'future@example.test').length,
      0,
      'future timestamp must not fire'
    );
  });

  it('one user transport failure does not block or mark the others', async () => {
    const p = freshPath();
    createDatabase(p);
    seedUser(p, { id: 'bad', email: 'broken@example.test', enabled: 1, next: PAST });
    seedUser(p, { id: 'good', email: 'healthy@example.test', enabled: 1, next: PAST });

    const mailer = new FakeMailer();
    mailer.failFor.add('broken@example.test');
    const store = new GhostLedgerStore(p);

    const result = await dispatchDueRecheckDigests({ store, mailer, now: PAST + 60_000 });
    assert.equal(result.sent, 1, 'the healthy user still gets the digest');
    assert.equal(result.failed, 1, 'the failure is counted, not thrown');
    assert.equal(digestSentAt(p, 'good')!, PAST + 60_000, 'successful send is marked');
    assert.equal(
      digestSentAt(p, 'bad'),
      null,
      'a failed send must not be marked — it retries next tick'
    );

    const retry = await dispatchDueRecheckDigests({ store, mailer, now: PAST + 120_000 });
    assert.equal(retry.sent, 0, 'healthy user stays in cooldown');
    assert.equal(retry.failed, 1, 'failed user is retried');
  });

  it('outbound payload is a fixed string — exact subject/body, zero PII, optional APP_URL only', async () => {
    const p = freshPath();
    createDatabase(p);
    seedUser(p, { id: 'u1', email: 'payload@example.test', enabled: 1, next: PAST });
    const store = new GhostLedgerStore(p);

    const withUrl = new FakeMailer();
    await dispatchDueRecheckDigests({
      store,
      mailer: withUrl,
      now: PAST + 60_000,
      appUrl: 'https://ghostledger.test',
    });
    const msg = withUrl.sent[0];
    assert.equal(msg.subject, RECHECK_DIGEST_SUBJECT, 'subject is the fixed string');
    assert.equal(
      msg.text,
      `${RECHECK_DIGEST_SUBJECT}\n\nOpen GhostLedger: https://ghostledger.test`,
      'body is the fixed string plus APP_URL — nothing else'
    );

    // Reset the cooldown, then send without APP_URL configured.
    const db = new DatabaseSync(p);
    db.prepare('UPDATE users SET last_digest_sent_at = NULL WHERE id = ?').run('u1');
    db.close();
    const noUrl = new FakeMailer();
    await dispatchDueRecheckDigests({ store, mailer: noUrl, now: PAST + 60_000 });
    assert.equal(noUrl.sent[0].text, RECHECK_DIGEST_SUBJECT, 'no APP_URL -> fixed line only');

    // No broker ids, no names, no counts, no profile data in subject or body.
    for (const m of [...withUrl.sent, ...noUrl.sent]) {
      assert.equal(m.subject.includes('@'), false, 'no address in the subject');
      assert.equal(m.text.includes('@'), false, 'no address in the body');
      assert.ok(!/\d+\s+recheck/i.test(m.text), 'no counts in the body');
    }
  });

  it('the batch is bounded: 60 due users with batchSize 50 sends exactly 50', async () => {
    const p = freshPath();
    createDatabase(p);
    for (let i = 0; i < 60; i++) {
      seedUser(p, {
        id: `u${i}`,
        email: `batch-${i}@example.test`,
        enabled: 1,
        next: PAST + i,
      });
    }
    const mailer = new FakeMailer();
    const store = new GhostLedgerStore(p);

    const result = await dispatchDueRecheckDigests({
      store,
      mailer,
      now: PAST + 60_000,
      batchSize: 50,
    });
    assert.equal(result.sent, 50, 'batchSize must cap the run');
    assert.equal(mailer.sent.length, 50);
  });
});

describe('recheck digest store semantics', () => {
  it('disabling clears both timestamps; enabling stores the provided ones', async () => {
    const p = freshPath();
    const store = new GhostLedgerStore(p);
    const user = await store.createUser({
      email: 'prefs@example.test',
      password: 'correct-horse-battery',
      recoveryVerifier: 'R'.repeat(43),
      accountEnvelope: '{"schema_version":5}',
      vaultEnvelope: '{"schema_version":5}',
    });

    // Enable with a due timestamp: both stored.
    let row = store.updateUserVault({
      userId: user.id,
      vaultEnvelope: '{"schema_version":5}',
      recheckAlertsEnabled: true,
      nextRecheckAt: PAST,
    });
    assert.equal(row.recheck_alerts_enabled, 1);
    assert.equal(row.next_recheck_at, PAST, 'enabled row stores the client timestamp');

    // Disable: both timestamps cleared in the same update.
    row = store.updateUserVault({
      userId: user.id,
      vaultEnvelope: '{"schema_version":5}',
      recheckAlertsEnabled: false,
      nextRecheckAt: PAST,
    });
    assert.equal(row.recheck_alerts_enabled, 0, 'flag flips off');
    assert.equal(row.next_recheck_at, null, 'disabling clears next_recheck_at');
    assert.equal(row.last_digest_sent_at, null, 'disabling clears last_digest_sent_at');

    // Omitted flag + omitted timestamp on an ordinary vault sync: untouched.
    row = store.updateUserVault({ userId: user.id, vaultEnvelope: '{"schema_version":5}' });
    assert.equal(row.recheck_alerts_enabled, 0, 'ordinary sync leaves the flag alone');
    assert.equal(row.next_recheck_at, null);

    // Enabled with an omitted timestamp keeps the previous value.
    store.updateUserVault({
      userId: user.id,
      vaultEnvelope: '{}',
      recheckAlertsEnabled: true,
      nextRecheckAt: FUTURE,
    });
    row = store.updateUserVault({
      userId: user.id,
      vaultEnvelope: '{}',
      recheckAlertsEnabled: true,
    });
    assert.equal(row.next_recheck_at, FUTURE, 'omitted timestamp keeps the stored value');
  });
});
