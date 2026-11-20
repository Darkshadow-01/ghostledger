import { describe, it, expect, beforeAll, afterAll } from 'vitest';
import fs from 'node:fs';
import {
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
 * Stalled-challenge fixture: the broker entry page sends headers + a partial
 * document and never completes, so DOMContentLoaded never fires. The runner's
 * commit-level navigation + bounded readyState poll must fail the scan within
 * a bounded time (never hang), and the app must recover on the next scan.
 */
describe('Stalled challenge entry e2e', () => {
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

  it('fails the scan within a bounded time instead of hanging forever', async () => {
    await mock!.setScenario('stalled_challenge');
    const started = Date.now();
    await ui!.page.goto(`${server!.baseUrl}/`);
    const row = ui!.page.locator('tr', { hasText: 'Spokeo' });
    await row.getByRole('button', { name: 'Scan', exact: true }).click();

    await expectVisible(ui!.page.getByText(/^Scan error/), 45_000);
    const elapsed = Date.now() - started;
    // Bounded: the readyState poll (5s) must engage, and the flow must not
    // hang on the stalled document (no 30s+ navigation timeout).
    expect(elapsed).toBeGreaterThan(4_500);
    expect(elapsed).toBeLessThan(45_000);
  });

  it('recovers on the next scan once the challenge clears', async () => {
    await mock!.setScenario('listing');
    await ui!.page.goto(`${server!.baseUrl}/`);
    const row = ui!.page.locator('tr', { hasText: 'Spokeo' });
    await row.getByRole('button', { name: 'Scan', exact: true }).click();
    await expectVisible(
      ui!.page.getByText('Scan complete: listing status is "found".'),
      60_000,
    );
    await expectVisible(row.getByText('found', { exact: true }));
    expect(fs.existsSync(vaultDir)).toBe(true);
  });
});
