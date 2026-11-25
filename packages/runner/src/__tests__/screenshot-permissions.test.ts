import { describe, it, expect, afterEach } from 'vitest';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import crypto from 'node:crypto';
import { chromium, type Browser } from 'playwright';
import { captureScreenshot } from '../screenshot.js';

/**
 * HARDENING-AUDIT.md P1-3: evidence screenshots are the only plaintext PII
 * GhostLedger keeps on disk. Both the directory and the PNG inherited umask
 * 0022 (0755 / 0644) — every local account could read them while vault.db
 * stayed encrypted.
 */
describe('Evidence screenshot permissions (P1-3)', () => {
  let browser: Browser | undefined;
  let cleanupDir: string | undefined;

  afterEach(async () => {
    await browser?.close();
    browser = undefined;
    if (cleanupDir) fs.rmSync(cleanupDir, { recursive: true, force: true });
    cleanupDir = undefined;
  });

  it('stores the screenshots directory and the PNG owner-only', async () => {
    cleanupDir = path.join(
      os.tmpdir(),
      `ghostledger-shot-perm-${crypto.randomBytes(8).toString('hex')}`,
    );
    const screenshotsDir = path.join(cleanupDir, 'screenshots'); // does not exist yet

    browser = await chromium.launch({ headless: true });
    const page = await browser.newPage();
    await page.setContent('<html><body><h1>fixture</h1></body></html>');

    const file = await captureScreenshot(page, { screenshotsDir, kind: 'before_scan' });

    expect(fs.statSync(screenshotsDir).mode & 0o077).toBe(0);
    expect(fs.statSync(file).mode & 0o077).toBe(0);
  }, 30_000);
});
