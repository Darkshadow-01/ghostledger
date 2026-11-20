import type { Page, Response } from 'playwright';

/**
 * Commit-bounded navigation (shared by FlowRunner and the drift canary):
 * waitUntil 'commit' so a challenge page that replaces its document still
 * resolves, then poll readyState for at most 5s so a stalled entry page
 * escapes instead of hanging the caller. Never waits for full load.
 * `timeoutMs` bounds the goto itself — drift passes a tighter 10s so one
 * stalled broker can't eat the whole canary budget.
 * Returns the main-document response (null for redirects/none).
 */
export async function gotoCommitBounded(
  page: Page,
  url: string,
  timeoutMs = 30_000,
): Promise<Response | null> {
  const response = await page.goto(url, { waitUntil: 'commit', timeout: timeoutMs });
  await page
    .waitForFunction('document.readyState !== "loading"', undefined, { timeout: 5_000 })
    .catch(() => undefined);
  return response;
}
