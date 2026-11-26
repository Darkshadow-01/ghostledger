import { describe, it, expect, beforeAll, afterAll } from 'vitest';
import fs from 'node:fs';
import path from 'node:path';
import {
  PASSPHRASE,
  makeTempVaultDir,
  startMockBroker,
  startNextServer,
  launchUi,
  completeProfileSetup,
  assertNoPii,
  expectVisible,
  listZipEntryNames,
  type MockBroker,
  type NextServer,
  type Ui,
} from './harness';

/**
 * Phase B lifecycle, driven end-to-end through the real UI against a local
 * mock broker (never live sites): pre-flight gate → scan → opt-out with human
 * pause gates → confirmation-evidence gate → recheck (unchanged / reappeared)
 * → export ZIP → passphrase wipe. Zero PII in browser console and server logs
 * is asserted for the whole file.
 */
describe('Phase B lifecycle e2e', () => {
  let vaultDir = '';
  let mock: MockBroker | undefined;
  let server: NextServer | undefined;
  let ui: Ui | undefined;

  beforeAll(async () => {
    vaultDir = makeTempVaultDir();
    mock = await startMockBroker();
    server = await startNextServer({ vaultDir, mockOrigin: mock.origin });
    ui = await launchUi(server.baseUrl);
  }, 180_000);

  afterAll(async () => {
    await ui?.close();
    await server?.stop();
    await mock?.close();
    if (ui) assertNoPii(ui.consoleLines, 'browser console');
    if (server) assertNoPii(server.logs, 'server stdout/stderr');
    if (vaultDir) fs.rmSync(vaultDir, { recursive: true, force: true });
  }, 60_000);

  const page = () => ui!.page;
  const base = () => server!.baseUrl;

  it('creates and unlocks a fresh vault from the Setup page', async () => {
    await completeProfileSetup(page(), base());
    expect(fs.existsSync(path.join(vaultDir, 'vault.db'))).toBe(true);

    await page().goto(`${base()}/`);
    await expectVisible(page().getByRole('heading', { name: 'Removal Dashboard' }));
    await expectVisible(page().getByText('Tracked Data Brokers'));
  });

  it('serves a favicon so the browser console never logs a 404 on boot', async () => {
    const res = await page().request.get(`${base()}/favicon.ico`);
    expect(res.status()).toBe(200);
  });

  it('pre-flight gate blocks an opt-out missing the required profile_url', async () => {
    await page().goto(`${base()}/broker/spokeo`);
    await page().getByRole('button', { name: /Launch Assisted Removal/ }).click();
    await expectVisible(page().getByText(/\[PROFILE_INCOMPLETE\]/), 30_000);
    await expectVisible(page().getByText(/profile_url/));
  });

  it('scan classifies the mocked listing as found', async () => {
    await mock!.setScenario('listing');
    await page().goto(`${base()}/`);
    const row = page().locator('tr', { hasText: 'Spokeo' });
    await row.getByRole('button', { name: 'Scan', exact: true }).click();
    await expectVisible(page().getByText('Scan complete: listing status is "found".'), 60_000);
    await expectVisible(row.getByText('found', { exact: true }));
    // Offline-safety: the scan must have hit the local mock, never a live broker.
    expect(mock!.pageRequestCount()).toBeGreaterThan(0);
  });

  it('ledger badge increments after a scan without a page reload', async () => {
    const badge = page().getByTestId('ledger-badge');
    const count = async () =>
      Number(/Ledger verified \((\d+)\)/.exec((await badge.textContent()) ?? '')?.[1] ?? '-1');
    const before = await count();
    expect(before).toBeGreaterThanOrEqual(0);

    // Re-scan the same state (zero-transition recheck) — still a new audit row.
    const row = page().locator('tr', { hasText: 'Spokeo' });
    await row.getByRole('button', { name: 'Scan', exact: true }).click();
    await expectVisible(page().getByText('Scanning spokeo...'));
    await expectVisible(page().getByText(/^Scan complete:/), 60_000);

    // No navigation or reload: the badge must refresh in place.
    await expect.poll(count, { timeout: 15_000 }).toBe(before + 1);
  });

  it('opt-out surfaces both human pause gates and lands on awaiting_email', async () => {
    await page().goto(`${base()}/broker/spokeo`);
    await page().fill('#profileUrl', 'https://www.spokeo.com/Profile-12345');
    await page().getByRole('button', { name: /Launch Assisted Removal/ }).click();

    await expectVisible(page().getByText('CAPTCHA REQUIRED'), 60_000);
    await page().getByRole('button', { name: /Continue/ }).click();
    await expectVisible(page().getByText('VERIFY EMAIL LINK'), 60_000);
    await page().getByRole('button', { name: /Continue/ }).click();
    await expectVisible(page().getByText('COMPLETED', { exact: true }), 60_000);

    await page().goto(`${base()}/`);
    const row = page().locator('tr', { hasText: 'Spokeo' });
    await expectVisible(row.getByText('awaiting email', { exact: true }));
    await expectVisible(row.getByRole('button', { name: 'Verify Email' }));
  });

  it('confirmation-evidence gate accepts Verify Email (after-submit proof)', async () => {
    const row = page().locator('tr', { hasText: 'Spokeo' });
    await row.getByRole('button', { name: 'Verify Email' }).click();
    await expectVisible(page().getByText(/Confirmed removal for spokeo!/), 30_000);
    await expectVisible(row.getByText('confirmed removed', { exact: true }));
  });

  it('clean recheck leaves state untouched and attaches recheck evidence', async () => {
    await mock!.setScenario('no_listing');
    await page().goto(`${base()}/`);
    const row = page().locator('tr', { hasText: 'Spokeo' });
    const badgeBefore = await row.locator('span.badge').first().textContent();

    await row.getByRole('button', { name: 'Scan', exact: true }).click();
    await expectVisible(page().getByText(/^Scan complete:/), 60_000);

    const badgeAfter = await row.locator('span.badge').first().textContent();
    expect(badgeAfter).toBe(badgeBefore);

    await row.getByRole('link', { name: /View Evidence/ }).click();
    // The scan attaches one badge per screenshot — any recheck badge proves it.
    await expectVisible(page().getByText('recheck', { exact: true }).first());
  });

  it('recheck that finds the listing again marks the record reappeared', async () => {
    await mock!.setScenario('listing');
    await page().goto(`${base()}/`);
    const row = page().locator('tr', { hasText: 'Spokeo' });
    await row.getByRole('button', { name: 'Scan', exact: true }).click();
    await expectVisible(
      page().getByText('Scan complete: listing status is "reappeared".'),
      60_000,
    );
    await expectVisible(row.getByText('reappeared', { exact: true }));
  });

  // ── Phase C additions (Accountability) ─────────────────────────────────────

  it('serves the hash-chained ledger as verifiable JSON (no-store)', async () => {
    const resp = await page().request.get(`${base()}/api/ledger`);
    expect(resp.status()).toBe(200);
    expect(resp.headers()['cache-control']).toBe('no-store');
    const body = (await resp.json()) as {
      ok: boolean;
      entries: number;
      firstBrokenId: string | null;
      tipHash: string;
    };
    expect(body.ok).toBe(true);
    expect(body.entries).toBeGreaterThan(0);
    expect(body.firstBrokenId).toBeNull();
    expect(body.tipHash).toMatch(/^[0-9a-f]{64}$/);
  });

  it('downloads the legal evidence dossier as a real PDF (no-store)', async () => {
    const resp = await page().request.get(`${base()}/api/dossier?broker=spokeo`);
    expect(resp.status()).toBe(200);
    expect(resp.headers()['content-type']).toContain('application/pdf');
    expect(resp.headers()['cache-control']).toBe('no-store');
    expect(resp.headers()['content-disposition']).toMatch(/[0-9a-f-]{36}-dossier\.pdf/);
    const pdf = Buffer.from(await resp.body());
    expect(pdf.subarray(0, 5).toString('latin1')).toBe('%PDF-');
  });

  it('shows the overdue statutory notice on the broker page', async () => {
    await page().goto(`${base()}/broker/spokeo`);
    const notice = page().getByTestId('statutory-notice');
    await expectVisible(notice, 30_000);
    const text = (await notice.textContent()) ?? '';
    expect(text).toContain('1798.105'); // CCPA right to delete
    expect(text).toContain('Spokeo');
    expect(text).toContain('STATUTORY NOTICE');
  });

  it('due-for-recheck filter shows only overdue records (read-site clock)', async () => {
    await page().goto(`${base()}/`);
    await page().getByTestId('due-filter').getByRole('checkbox').check();
    const rows = page().locator('tbody tr');
    // Only spokeo has a record, and the +40d clock offset makes its 30-day
    // recheck deadline overdue — every other broker has no record at all.
    await expect.poll(() => rows.count()).toBe(1);
    await expectVisible(rows.filter({ hasText: 'Spokeo' }));
    await expectVisible(page().getByTestId('recheck-due-badge'));
  });

  it('exports an unencrypted ZIP via a no-store download', async () => {
    await page().goto(`${base()}/`);
    await expectVisible(page().getByText(/unencrypted/i));

    const downloadPromise = page().waitForEvent('download');
    await page().getByRole('link', { name: /Export My Data/ }).click();
    const download = await downloadPromise;
    expect(download.suggestedFilename()).toMatch(
      /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}-export\.zip$/,
    );
    const zipPath = await download.path();
    if (!zipPath) {
      throw new Error('export download had no file path');
    }
    const zip = fs.readFileSync(zipPath);
    expect(zip.subarray(0, 4).equals(Buffer.from([0x50, 0x4b, 0x03, 0x04]))).toBe(true);
    const names = listZipEntryNames(zip);
    expect(names).toContain('manifest.json');
    expect(names).toContain('ledger.json');
    expect(names).toContain('profile.json');
    expect(names.filter((n) => n.startsWith('evidence/')).length).toBeGreaterThanOrEqual(3);

    const resp = await page().request.get(`${base()}/api/export`);
    expect(resp.status()).toBe(200);
    expect(resp.headers()['cache-control']).toBe('no-store');
    expect(resp.headers()['content-type']).toContain('application/zip');
    expect(resp.headers()['content-disposition']).toMatch(/[0-9a-f-]{36}-export\.zip/);
  });

  it('wipe rejects a wrong passphrase, then destroys everything with the right one', async () => {
    await page().goto(`${base()}/setup`);

    // Cancel path: the in-app modal closes, nothing is deleted, no native dialogs.
    await page().getByRole('button', { name: /Wipe All Local Data/ }).click();
    await expectVisible(page().locator('#wipePassphrase'));
    await page().getByRole('button', { name: 'Cancel', exact: true }).click();
    await expect.poll(() => page().locator('#wipePassphrase').count()).toBe(0);
    expect(fs.existsSync(path.join(vaultDir, 'vault.db'))).toBe(true);

    // Wrong passphrase: in-app error surfaced, nothing deleted.
    await page().getByRole('button', { name: /Wipe All Local Data/ }).click();
    await page().locator('#wipePassphrase').fill('WrongE2ePassphrase99');
    await page().getByTestId('wipe-confirm').click();
    await expectVisible(page().getByText('Incorrect passphrase — nothing was deleted.'), 30_000);
    expect(fs.existsSync(path.join(vaultDir, 'vault.db'))).toBe(true);
    await page().goto(`${base()}/`);
    await expectVisible(page().getByRole('heading', { name: 'Removal Dashboard' }));

    // Correct passphrase: vault gone, app back at the locked dashboard.
    await page().goto(`${base()}/setup`);
    await page().getByRole('button', { name: /Wipe All Local Data/ }).click();
    await page().locator('#wipePassphrase').fill(PASSPHRASE);
    await page().getByTestId('wipe-confirm').click();
    // Role-scoped: Next's route announcer mirrors the page h1, so a bare
    // getByText matches both and trips strict mode (P3-18 fallout).
    await expectVisible(page().getByRole('heading', { name: 'Unlock Local Privacy Vault' }), 30_000);
    expect(fs.readdirSync(vaultDir)).toEqual([]);
    // The migrated wipe never opens a native dialog (hooks retained in harness).
    expect(ui!.dialogMessages).toEqual([]);
  });

  it('requests only localhost origins for the whole lifecycle (zero egress)', () => {
    // Every request the page made — app, mock broker, assets — must be local.
    expect(ui!.externalHosts).toEqual([]);
  });
});
