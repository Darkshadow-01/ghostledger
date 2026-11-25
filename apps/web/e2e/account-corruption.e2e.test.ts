import { describe, it, expect, beforeAll, afterAll } from 'vitest';
import fs from 'node:fs';
import path from 'node:path';
import {
  makeTempVaultDir,
  startNextServer,
  launchUi,
  completeProfileSetup,
  expectVisible,
  assertNoPii,
  PASSPHRASE,
  type NextServer,
  type Ui,
} from './harness';

/**
 * HARDENING-AUDIT.md P1-5: a truncated account.json used to be silently
 * treated as "no account" — sign-in, recovery and setup all failed with a
 * generic auth error and the only delete dialog sat behind the unlock that
 * could never succeed. The dead end must become a stated, actionable path:
 * the app says the file is damaged and offers the typed-DELETE reset without
 * requiring unlock, then setup works again from scratch.
 */
describe('Corrupted account.json recovery e2e (P1-5)', () => {
  let vaultDir = '';
  let server: NextServer | undefined;
  let ui: Ui | undefined;

  beforeAll(async () => {
    vaultDir = makeTempVaultDir();
    // Power-loss truncation: a real signUp, cut mid-file.
    const full = JSON.stringify(
      {
        version: 1,
        email: 'zebulon.quixote@example.com',
        password: { saltHex: 'aa', wrappedHex: 'bb' },
        recovery: { saltHex: 'cc', wrappedHex: 'dd' },
        createdAt: 1,
      },
      null,
      2,
    );
    fs.writeFileSync(path.join(vaultDir, 'account.json'), full.slice(0, 40));
    server = await startNextServer({ vaultDir, mockOrigin: 'http://127.0.0.1:1' });
    ui = await launchUi(server.baseUrl);
  }, 180_000);

  afterAll(async () => {
    await ui?.close();
    await server?.stop();
    if (ui) assertNoPii(ui.consoleLines, 'browser console');
    if (server) assertNoPii(server.logs, 'server stdout/stderr');
    if (vaultDir) fs.rmSync(vaultDir, { recursive: true, force: true });
  }, 60_000);

  it('states the file is damaged instead of blaming the password', async () => {
    await ui!.page.goto(`${server!.baseUrl}/signin`);
    await ui!.page.fill('#email', 'zebulon.quixote@example.com');
    await ui!.page.fill('#password', PASSPHRASE);
    await ui!.page.getByRole('button', { name: 'Sign in', exact: true }).click();

    // Two alerts: the form error and the reset panel — read them together.
    // (Scoped past Next's permanent role="alert" route announcer, which would
    // otherwise be .first() and read as an empty message.)
    const alerts = ui!.page.locator('[role="alert"]:not(#__next-route-announcer__)');
    await expectVisible(alerts.first());
    const shown = (await alerts.allTextContents()).join('\n');
    expect(shown).toContain('Local account file is damaged');
    // Not the misleading no-enumeration message that sent users in circles.
    expect(shown).not.toContain('Invalid email or password');
  });

  it('offers the typed-DELETE reset without ever unlocking', async () => {
    await expectVisible(ui!.page.getByRole('button', { name: 'Delete local account…' }));
    await ui!.page.getByRole('button', { name: 'Delete local account…' }).click();

    const dialog = ui!.page.getByRole('dialog');
    await expectVisible(dialog);
    const deleteBtn = ui!.page.getByRole('button', { name: 'Delete forever' });
    // Gate stays shut until the exact word is typed.
    expect(await deleteBtn.isDisabled()).toBe(true);
    await ui!.page.fill('#deleteConfirm', 'delete');
    expect(await deleteBtn.isDisabled()).toBe(true);
    await ui!.page.fill('#deleteConfirm', 'DELETE');
    expect(await deleteBtn.isEnabled()).toBe(true);
    await deleteBtn.click();
  });

  it('removes the damaged file and lets setup run again', async () => {
    await expectVisible(ui!.page.getByRole('button', { name: 'Save Encrypted Profile' }));
    expect(fs.existsSync(path.join(vaultDir, 'account.json'))).toBe(false);

    await completeProfileSetup(ui!.page, server!.baseUrl);
    await ui!.page.goto(`${server!.baseUrl}/`);
    await expectVisible(ui!.page.getByRole('heading', { name: 'Removal Dashboard' }));
  });
});
