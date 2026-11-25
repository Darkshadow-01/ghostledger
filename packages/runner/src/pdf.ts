import { chromium } from 'playwright';

/**
 * Renders an HTML document to PDF with the runner's existing Playwright
 * chromium (D1: no pure-TS PDF writer, no new dependency). Always headless —
 * a dossier is a local document, never a visible window.
 *
 * Renders are serialized through a one-slot queue: N concurrent dossier
 * requests share a single Chromium window one after another instead of
 * spawning N browsers (HARDENING-AUDIT.md P2-13). Each render still launches
 * and closes its own browser, so a crash never poisons later renders — there
 * is no long-lived singleton to go stale.
 */
let queue: Promise<void> = Promise.resolve();

export async function renderPdf(html: string): Promise<Buffer> {
  const result = queue.then(() => renderOnce(html));
  // Swallow the failure for the *next* waiter; the caller still gets it.
  queue = result.then(
    () => undefined,
    () => undefined,
  );
  return result;
}

async function renderOnce(html: string): Promise<Buffer> {
  const browser = await chromium.launch({ headless: true });
  try {
    const page = await browser.newPage();
    await page.setContent(html, { waitUntil: 'commit' });
    return Buffer.from(await page.pdf({ format: 'A4', printBackground: true }));
  } finally {
    await browser.close();
  }
}
