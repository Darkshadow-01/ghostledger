import type { Page, Response } from 'playwright';

const LOOPBACK_HOSTS: ReadonlySet<string> = new Set(['localhost', '127.0.0.1', '[::1]']);

/**
 * Navigation scheme gate (HARDENING-AUDIT.md P1-1). BrokerSpec is https-only
 * at parse time, but runFlow() also takes an initialUrl and rewrite targets
 * that never pass through the schema. Anything non-https is refused before a
 * browser is launched: a file:// target would be screenshotted into evidence.
 * Loopback http:// is the mock/fixture transport, so it is granted only when
 * a rewrite map is active or GHOSTLEDGER_MOCK_BROKERS is set.
 */
export function assertNavigableUrl(raw: string, mockMode: boolean): void {
  let url: URL;
  try {
    url = new URL(raw);
  } catch {
    throw new Error('navigation blocked: target must use https:// (not an absolute URL).');
  }
  if (url.protocol === 'https:') return;
  const loopback = LOOPBACK_HOSTS.has(url.hostname);
  if (url.protocol === 'http:' && loopback && mockMode) return;
  throw new Error(
    `navigation blocked: target must use https:// (scheme "${url.protocol}").` +
      (loopback ? ' Loopback http:// requires GHOSTLEDGER_MOCK_BROKERS to be set.' : ''),
  );
}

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
