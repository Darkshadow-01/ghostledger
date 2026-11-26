import { describe, it, expect, beforeAll, afterAll } from 'vitest';
import fs from 'node:fs';
import path from 'node:path';
import {
  makeTempVaultDir,
  startMockBroker,
  startNextServer,
  launchUi,
  assertNoPii,
  expectVisible,
  PII,
  type MockBroker,
  type NextServer,
  type Ui,
} from './harness';

/** Local-only account credentials — synthetic, never a real person. */
const SIGNUP_PASSWORD = 'LifecycleSignupPass1!';
const CHANGED_PASSWORD = 'LifecycleChangedPass2!';
const RECOVERED_PASSWORD = 'LifecycleRecovered3!';
const WRONG_PASSWORD = 'WrongPassword123!';
const KEY_RE = /^GL-([A-Z0-9]{4}-){4}[A-Z0-9]{4}$/;

/**
 * Slice 2 account lifecycle, driven end-to-end through the real UI with zero
 * server egress: sign-up → one-time recovery key → wrong-password rejection
 * (no enumeration) → email in full on /profile → password change → recovery-key rotation →
 * typed-DELETE account removal. Zero PII in browser console and server logs
 * is asserted for the whole file.
 */
describe('Account lifecycle e2e', () => {
  let vaultDir = '';
  let mock: MockBroker | undefined;
  let server: NextServer | undefined;
  let ui: Ui | undefined;
  let recoveryKey1 = '';
  let recoveryKey2 = '';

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
  // Next.js keeps a permanent role="alert" route announcer in the DOM. A bare
  // getByRole('alert') matches it first and reads '' instead of the real
  // message — scope every error assertion away from it.
  const alert = () => page().locator('[role="alert"]:not(#__next-route-announcer__)');

  it('first-run / has a real page heading and a setup path (P3-18)', async () => {
    await page().goto(`${base()}/`);
    // Fresh vault: the unlock dialog is the whole page — it must carry the
    // page's h1 (a stressed first-run user lands here with no heading).
    await expectVisible(page().locator('h1'));
    expect((await page().locator('h1').first().textContent())?.trim().length).toBeGreaterThan(0);
    await expectVisible(page().getByRole('link', { name: 'First time? Set up your vault' }));
  });

  it('signs up from /signup and shows the recovery key exactly once', async () => {
    await page().goto(`${base()}/signup`);
    await expectVisible(page().getByRole('heading', { name: 'Create your GhostLedger account' }));
    await page().fill('#email', PII.email);
    await page().fill('#password', SIGNUP_PASSWORD);
    await page().locator('input[type="checkbox"]').check();
    await page().getByRole('button', { name: 'Create account' }).click();

    await expectVisible(page().getByRole('heading', { name: 'Save your recovery key' }));
    recoveryKey1 = (await page().locator('code').first().textContent()) ?? '';
    expect(recoveryKey1).toMatch(KEY_RE);

    // Local-only storage: account.json holds wrapped keys, never the password.
    const accountRaw = fs.readFileSync(path.join(vaultDir, 'account.json'), 'utf8');
    expect(accountRaw).not.toContain(SIGNUP_PASSWORD);
    expect(fs.existsSync(path.join(vaultDir, 'vault.db'))).toBe(true);

    await page().locator('input[type="checkbox"]').check();
    await page().getByRole('button', { name: 'Continue' }).click();
    await expectVisible(page().getByRole('heading', { name: 'Removal Dashboard' }));
  });

  it('locks from the header and unlocks through the dialog; wrong password rejected', async () => {
    await page().goto(`${base()}/`);
    await page().getByRole('button', { name: 'Lock Vault', exact: true }).click();
    await expectVisible(page().getByRole('heading', { name: 'Unlock Local Privacy Vault' }));

    const dialog = page().getByRole('dialog');
    await dialog.locator('#passphrase').fill(WRONG_PASSWORD);
    await dialog.getByRole('button', { name: 'Unlock Vault' }).click();
    await expectVisible(alert());
    expect(await alert().textContent()).toContain('Invalid email or password');

    await dialog.locator('#passphrase').fill(SIGNUP_PASSWORD);
    await dialog.getByRole('button', { name: 'Unlock Vault' }).click();
    await expect.poll(() => page().locator('#passphrase').count()).toBe(0);
    await expectVisible(page().getByRole('heading', { name: 'Removal Dashboard' }));
  });

  it('rejects a wrong password without revealing whether the account exists', async () => {
    await page().goto(`${base()}/signin`);
    await expectVisible(page().getByRole('heading', { name: 'Sign in', exact: true }));
    await page().fill('#email', PII.email);
    await page().fill('#password', WRONG_PASSWORD);
    await page().getByRole('button', { name: 'Sign in', exact: true }).click();

    await expectVisible(alert());
    expect(await alert().textContent()).not.toContain(PII.email);

    await page().fill('#password', SIGNUP_PASSWORD);
    await page().getByRole('button', { name: 'Sign in', exact: true }).click();
    await expectVisible(page().getByRole('heading', { name: 'Removal Dashboard' }));
  });

  it('shows the account email in full on /profile with no Reveal control', async () => {
    await page().goto(`${base()}/profile`);
    await expectVisible(page().getByRole('heading', { name: 'User Profile' }));
    // Full email, no mask — profile values are plain by design now.
    await expectVisible(page().getByText(PII.email, { exact: false }));
    expect(await page().getByText(/z•+@example\.com/).count()).toBe(0);
    expect(await page().getByRole('button', { name: 'Reveal' }).count()).toBe(0);
    // Passwords stay masked regardless: type=password on the change form.
    expect(await page().locator('#currentPassword').getAttribute('type')).toBe('password');
  });

  it('changes the password; the old one stops working', async () => {
    await page().fill('#currentPassword', SIGNUP_PASSWORD);
    await page().fill('#newPassword', CHANGED_PASSWORD);
    await page().getByRole('button', { name: 'Update password' }).click();
    await expectVisible(page().getByText('Password updated.'));

    await page().goto(`${base()}/signin`);
    await page().fill('#email', PII.email);
    await page().fill('#password', SIGNUP_PASSWORD);
    await page().getByRole('button', { name: 'Sign in', exact: true }).click();
    await expectVisible(alert());

    await page().fill('#password', CHANGED_PASSWORD);
    await page().getByRole('button', { name: 'Sign in', exact: true }).click();
    await expectVisible(page().getByRole('heading', { name: 'Removal Dashboard' }));
  });

  it('rotates the recovery key; the old key stops working offline', async () => {
    await page().goto(`${base()}/profile`);
    await page().getByRole('button', { name: 'Generate new key' }).click();
    await page().fill('#rotatePassword', CHANGED_PASSWORD);
    await page().getByRole('button', { name: 'Generate new key' }).click();

    await expectVisible(page().getByRole('heading', { name: 'Save your recovery key' }));
    recoveryKey2 = (await page().locator('code').first().textContent()) ?? '';
    expect(recoveryKey2).toMatch(KEY_RE);
    expect(recoveryKey2).not.toBe(recoveryKey1);
    await page().locator('input[type="checkbox"]').check();
    await page().getByRole('button', { name: 'Continue' }).click();

    // Old key: rejected with no account details revealed.
    await page().goto(`${base()}/signin`);
    await page().getByRole('button', { name: 'Use your recovery key.' }).click();
    await page().fill('#recoveryKey', recoveryKey1);
    await page().fill('#newPassword', RECOVERED_PASSWORD);
    await page().getByRole('button', { name: 'Continue' }).click();
    await expectVisible(alert());
    expect(await alert().textContent()).not.toContain(PII.email);

    // Current key: resets the password and lands on the dashboard.
    await page().fill('#recoveryKey', recoveryKey2);
    await page().getByRole('button', { name: 'Continue' }).click();
    await expectVisible(page().getByRole('heading', { name: 'Removal Dashboard' }));
  });

  it('deletes the local account only after typing DELETE and the current password', async () => {
    await page().goto(`${base()}/profile`);
    await page().getByRole('button', { name: 'Delete local account' }).click();
    await expectVisible(page().locator('#deleteConfirm'));

    await page().keyboard.press('Escape');
    await expect.poll(() => page().locator('#deleteConfirm').count()).toBe(0);
    expect(fs.existsSync(path.join(vaultDir, 'account.json'))).toBe(true);

    await page().getByRole('button', { name: 'Delete local account' }).click();
    await page().fill('#deleteConfirm', 'DELETE');
    const deleteBtn = page().getByRole('button', { name: 'Delete forever' });

    // Typed DELETE alone must not be enough — the current password gates the
    // destructive action too (HARDENING-AUDIT.md P2-14).
    await expect.poll(() => deleteBtn.isDisabled()).toBe(true);

    // A wrong password deletes nothing and says why.
    await page().fill('#deletePassword', WRONG_PASSWORD);
    await expect.poll(() => deleteBtn.isDisabled()).toBe(false);
    await deleteBtn.click();
    // Scope to the dialog: Next.js injects a permanent `role="alert"`
    // route announcer that a bare getByRole('alert').first() would match.
    const dialogAlert = page().locator('.modal-scrim [role="alert"]');
    await expectVisible(dialogAlert);
    expect(await dialogAlert.textContent()).toContain('Invalid email or password');
    expect(fs.existsSync(path.join(vaultDir, 'account.json'))).toBe(true);
    expect(fs.existsSync(path.join(vaultDir, 'account.json'))).toBe(true);

    // The real current password completes the delete.
    await page().fill('#deletePassword', RECOVERED_PASSWORD);
    await deleteBtn.click();
    await expectVisible(page().getByRole('heading', { name: 'Unlock Local Privacy Vault' }));
    expect(fs.existsSync(path.join(vaultDir, 'account.json'))).toBe(false);
    expect(fs.existsSync(path.join(vaultDir, 'vault.db'))).toBe(false);
  });

  it('sign-in fails after deletion (no account left on this device)', async () => {
    await page().goto(`${base()}/signin`);
    await page().fill('#email', PII.email);
    await page().fill('#password', RECOVERED_PASSWORD);
    await page().getByRole('button', { name: 'Sign in', exact: true }).click();
    await expectVisible(alert());
    expect(await alert().textContent()).not.toContain(PII.email);
  });

  it('requests only localhost origins for the whole account lifecycle (zero egress)', () => {
    expect(ui!.externalHosts).toEqual([]);
  });
});
