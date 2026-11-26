import { describe, it, expect, beforeAll, afterAll } from 'vitest';
import fs from 'node:fs';
import {
  PII,
  makeTempVaultDir,
  startMockBroker,
  startNextServer,
  launchUi,
  completeProfileSetup,
  assertNoPii,
  expectVisible,
  type MockBroker,
  type NextServer,
  type Ui,
} from './harness';

/**
 * Accessibility & keyboard gates (plan §2 checks 1–5; check 6 — export
 * `no-store` + unencrypted warning — and the zero-PII console gate are asserted
 * by lifecycle.e2e, check 7's zero-egress listener is asserted there too).
 *
 * Order matters: the final test locks the vault, so it must run last.
 */
describe('a11y & keyboard e2e', () => {
  let vaultDir = '';
  let mock: MockBroker | undefined;
  let server: NextServer | undefined;
  let ui: Ui | undefined;

  beforeAll(async () => {
    vaultDir = makeTempVaultDir();
    mock = await startMockBroker();
    server = await startNextServer({ vaultDir, mockOrigin: mock.origin });
    ui = await launchUi(server.baseUrl);
    await completeProfileSetup(ui.page, server.baseUrl);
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

  const activeInfo = () =>
    page().evaluate(() => {
      const el = document.activeElement as HTMLElement | null;
      return {
        id: el?.id ?? '',
        text: (el?.textContent ?? '').trim(),
        inModal: el?.closest('.modal-scrim') !== null,
      };
    });

  it('Setup masks PII by default; Reveal toggles aria-pressed', async () => {
    await page().goto(`${base()}/setup`);
    const bodyText = await page().innerText('body');
    expect(bodyText).not.toContain(PII.first);
    expect(bodyText).not.toContain(PII.last);
    expect(bodyText).not.toContain(PII.email);
    expect(await page().locator('#nameFirst').getAttribute('type')).toBe('password');
    expect(await page().locator('#email').getAttribute('type')).toBe('password');

    const reveal = page().getByRole('button', { name: 'Reveal' });
    expect(await reveal.getAttribute('aria-pressed')).toBe('false');
    await reveal.click();
    expect(await reveal.getAttribute('aria-pressed')).toBe('true');
    expect(await page().locator('#nameFirst').getAttribute('type')).toBe('text');
    expect(await page().locator('#email').getAttribute('type')).toBe('email');
    await reveal.click();
    expect(await reveal.getAttribute('aria-pressed')).toBe('false');
    expect(await page().locator('#nameFirst').getAttribute('type')).toBe('password');
  });

  it('Broker Detail masks the profile URL until Reveal', async () => {
    await page().goto(`${base()}/broker/spokeo`);
    expect(await page().locator('#profileUrl').getAttribute('type')).toBe('password');
    const reveal = page().getByRole('button', { name: 'Reveal' });
    expect(await reveal.getAttribute('aria-pressed')).toBe('false');
    await reveal.click();
    expect(await reveal.getAttribute('aria-pressed')).toBe('true');
    expect(await page().locator('#profileUrl').getAttribute('type')).toBe('url');
    await reveal.click();
    expect(await reveal.getAttribute('aria-pressed')).toBe('false');
    expect(await page().locator('#profileUrl').getAttribute('type')).toBe('password');
  });

  it('Pause modal closes on Escape (Esc = Abort, run stops)', async () => {
    await page().goto(`${base()}/broker/spokeo`);
    await page().fill('#profileUrl', 'https://www.spokeo.com/Profile-12345');
    await page().getByRole('button', { name: /Launch Assisted Removal/ }).click();
    await expectVisible(page().getByRole('heading', { name: 'Captcha required' }), 60_000);
    await page().keyboard.press('Escape');
    await expect.poll(() => page().locator('#pause-title').count()).toBe(0);
  });

  it('Wipe modal never closes on Escape; initial focus is Cancel', async () => {
    await page().goto(`${base()}/setup`);
    await page().getByRole('button', { name: /Wipe All Local Data/ }).click();
    await expectVisible(page().locator('#wipePassphrase'));
    await expect.poll(async () => (await activeInfo()).text).toBe('Cancel');

    await page().keyboard.press('Escape');
    expect(await page().locator('#wipePassphrase').count()).toBe(1);

    // Close via Cancel so the rest of the suite can use the page.
    await page().getByRole('button', { name: 'Cancel', exact: true }).click();
    await expect.poll(() => page().locator('#wipePassphrase').count()).toBe(0);
    expect(fs.existsSync(`${vaultDir}/vault.db`)).toBe(true);
  });

  it('scan status is announced through a polite live region (P2-9)', async () => {
    await page().goto(`${base()}/`);
    const row = page().locator('tr', { hasText: 'Spokeo' });
    await row.getByRole('button', { name: 'Scan', exact: true }).click();

    // The region exists and carries the in-progress message …
    const status = page().getByRole('status');
    await expectVisible(status.filter({ hasText: 'Scanning spokeo' }));
    // … and updates to the result: the primary feedback channel of the app
    // must reach screen-reader users (WCAG 2.2 AA 4.1.3).
    await expectVisible(status.filter({ hasText: /^Scan complete:/ }), 60_000);
  });

  it('skip link is the first tab stop and moves focus to the content (P2-10)', async () => {
    await page().goto(`${base()}/`);
    await page().keyboard.press('Tab');
    const href = await page().evaluate(
      () => (document.activeElement as HTMLAnchorElement | null)?.getAttribute('href') ?? null,
    );
    expect(href).toBe('#main');

    await page().keyboard.press('Enter');
    await expect
      .poll(() => page().evaluate(() => document.activeElement?.id ?? ''))
      .toBe('main');
  });

  it('focused text inputs expose a 2px focus-visible outline (P2-11)', async () => {
    await page().goto(`${base()}/setup`);
    // Reach a field with the keyboard so :focus-visible genuinely applies —
    // a programmatic/click focus would not prove the keyboard affordance.
    let reached = false;
    for (let i = 0; i < 40 && !reached; i++) {
      await page().keyboard.press('Tab');
      reached = await page().evaluate(
        () => document.activeElement?.classList.contains('form-input') ?? false,
      );
    }
    expect(reached, 'never reached a .form-input by keyboard').toBe(true);

    const outline = await page().evaluate(() => {
      const s = getComputedStyle(document.activeElement as HTMLElement);
      return { style: s.outlineStyle, width: parseFloat(s.outlineWidth) };
    });
    expect(outline.style).not.toBe('none');
    expect(outline.width).toBeGreaterThanOrEqual(2);
  });

  it('honors prefers-reduced-motion by disabling transitions (P3-22)', async () => {
    await page().goto(`${base()}/`);
    await page().emulateMedia({ reducedMotion: 'reduce' });
    const transition = await page().evaluate(() => {
      const btn = document.querySelector('.btn');
      return btn ? getComputedStyle(btn).transitionProperty : 'no-.btn';
    });
    expect(transition).toBe('none');
  });

  it('Lock Vault locks; unlock dialog traps focus, Esc closes, restore to trigger', async () => {
    await page().goto(`${base()}/`);
    const lockBtn = page().getByRole('button', { name: 'Lock Vault' });
    await expectVisible(lockBtn);
    await lockBtn.click();
    await expectVisible(page().getByRole('heading', { name: 'Unlock Local Privacy Vault' }));

    // Initial focus lands on the passphrase input, inside the dialog.
    await expect.poll(async () => (await activeInfo()).id).toBe('passphrase');

    // Tab cycles inside the dialog (input ↔ Show) — never escapes to the page.
    for (let i = 0; i < 4; i++) {
      await page().keyboard.press('Tab');
      expect((await activeInfo()).inModal).toBe(true);
    }

    // Escape closes the dialog and returns focus to the header trigger (its
    // label flips to "Unlock Vault" once the vault is locked).
    await page().keyboard.press('Escape');
    await expectVisible(page().getByRole('heading', { name: 'Vault locked' }));
    expect(await page().locator('#passphrase').count()).toBe(0);
    await expect.poll(async () => (await activeInfo()).text).toMatch(/^(Lock|Unlock) Vault$/);
  });
});
