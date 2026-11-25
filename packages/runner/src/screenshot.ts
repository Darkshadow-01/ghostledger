import fs from 'node:fs';
import path from 'node:path';
import crypto from 'node:crypto';
import type { Page } from 'playwright';

export interface ScreenshotOptions {
  screenshotsDir: string;
  kind: 'before_scan' | 'after_submit' | 'recheck' | 'pause';
  fullPage?: boolean;
}

/**
 * Capture a screenshot strictly compliant with AGENTS.md:
 * - Filename MUST be ${uuid}-${kind}.png
 * - NEVER include user names, addresses, or any PII in the filename
 */
export async function captureScreenshot(
  page: Page,
  options: ScreenshotOptions,
): Promise<string> {
  if (!fs.existsSync(options.screenshotsDir)) {
    fs.mkdirSync(options.screenshotsDir, { recursive: true, mode: 0o700 });
  }

  const filename = `${crypto.randomUUID()}-${options.kind}.png`;
  const absolutePath = path.join(options.screenshotsDir, filename);

  await page.screenshot({
    path: absolutePath,
    fullPage: options.fullPage ?? false,
  });

  // Screenshots are the only plaintext PII on disk — never group/world
  // readable, whatever umask the server inherited (P1-3).
  fs.chmodSync(absolutePath, 0o600);

  return absolutePath;
}
