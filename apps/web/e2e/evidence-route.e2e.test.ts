import { describe, it, expect, beforeAll, afterAll } from 'vitest';
import fs from 'node:fs';
import path from 'node:path';
import crypto from 'node:crypto';
import {
  makeTempVaultDir,
  startNextServer,
  launchUi,
  completeProfileSetup,
  assertNoPii,
  type NextServer,
  type Ui,
} from './harness';

/**
 * HARDENING-AUDIT.md P1-4: /api/evidence/[filename] was the only
 * vault-reading route with no lock gate (export, dossier and ledger all
 * return 423) and it sent `private, max-age=3600` — so screenshot PII stayed
 * servable, and disk-cacheable for an hour, while the app reported itself
 * locked.
 */
describe('Evidence route lock gate e2e (P1-4)', () => {
  let vaultDir = '';
  let server: NextServer | undefined;
  let ui: Ui | undefined;
  const evidenceName = `${crypto.randomUUID()}-before_scan.png`;
  const evidenceUrl = (): string => `${server!.baseUrl}/api/evidence/${evidenceName}`;

  beforeAll(async () => {
    vaultDir = makeTempVaultDir();
    // Evidence already on disk from a previous session, while the freshly
    // started server has never been unlocked — the state auto-lock produces.
    fs.mkdirSync(path.join(vaultDir, 'screenshots'), { recursive: true });
    fs.writeFileSync(path.join(vaultDir, 'screenshots', evidenceName), 'fake-png-bytes');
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

  it('refuses the screenshot while the vault is locked', async () => {
    const res = await ui!.page.request.get(evidenceUrl());
    expect(res.status()).toBe(423);
    expect(res.headers()['cache-control']).toContain('no-store');
  });

  it('serves it with no-store once the vault is unlocked', async () => {
    await completeProfileSetup(ui!.page, server!.baseUrl);
    const res = await ui!.page.request.get(evidenceUrl());
    expect(res.status()).toBe(200);
    expect(res.headers()['cache-control']).toContain('no-store');
    expect(res.headers()['content-type']).toContain('image/png');
  });
});
