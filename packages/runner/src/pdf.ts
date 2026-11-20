import { chromium } from 'playwright';

/**
 * Renders an HTML document to PDF with the runner's existing Playwright
 * chromium (D1: no pure-TS PDF writer, no new dependency). Always headless —
 * a dossier is a local document, never a visible window.
 */
export async function renderPdf(html: string): Promise<Buffer> {
  const browser = await chromium.launch({ headless: true });
  try {
    const page = await browser.newPage();
    await page.setContent(html, { waitUntil: 'commit' });
    return Buffer.from(await page.pdf({ format: 'A4', printBackground: true }));
  } finally {
    await browser.close();
  }
}
