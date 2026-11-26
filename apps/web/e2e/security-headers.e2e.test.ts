import { describe, it, expect, beforeAll, afterAll } from 'vitest';
import fs from 'node:fs';
import {
  makeTempVaultDir,
  startNextServer,
  launchUi,
  expectVisible,
  assertNoPii,
  type NextServer,
  type Ui,
} from './harness';

/**
 * HARDENING-AUDIT.md P1-6: next.config.ts had no headers() block at all, so
 * every response shipped with zero CSP, no nosniff, no frame denial and
 * X-Powered-By: Next.js exposed. The wipe/delete dialogs are clickjackable
 * and any HTML-injection bug gets no second line of defense.
 *
 * style-src keeps 'unsafe-inline' because Next injects inline styles — a
 * documented deviation, not an oversight (plan T6).
 */
const EXPECTED_CSP = [
  "default-src 'self'",
  "script-src 'self'",
  "style-src 'self' 'unsafe-inline'",
  "img-src 'self' data:",
  "object-src 'none'",
  "base-uri 'self'",
  "frame-ancestors 'none'",
];

describe('HTTP security headers e2e (P1-6)', () => {
  let vaultDir = '';
  let server: NextServer | undefined;
  let ui: Ui | undefined;

  beforeAll(async () => {
    vaultDir = makeTempVaultDir();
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

  /** Every assertion the plan specifies, on both a page and an API route. */
  async function assertHardened(pathname: string): Promise<void> {
    const res = await fetch(`${server!.baseUrl}${pathname}`);
    const h = res.headers;
    const csp = h.get('content-security-policy') ?? '';
    for (const directive of EXPECTED_CSP) {
      expect(csp, `${pathname} CSP missing "${directive}"`).toContain(directive);
    }
    // Prod (`next start`) must never ship the dev-only escape hatch: the
    // build server is what users run, and 'unsafe-eval' would undo T6.
    expect(csp, `${pathname} leaked unsafe-eval`).not.toContain('unsafe-eval');
    expect(h.get('x-content-type-options')).toBe('nosniff');
    expect(h.get('x-frame-options')).toBe('DENY');
    expect(h.get('referrer-policy')).toBe('no-referrer');
    expect(h.get('permissions-policy')).toBe('camera=(), microphone=(), geolocation=()');
    expect(h.get('x-powered-by')).toBeNull();
  }

  it('sets the full header set on GET /', async () => {
    await assertHardened('/');
  });

  it('sets the full header set on GET /api/ledger', async () => {
    await assertHardened('/api/ledger');
  });

  it('gives every page a per-request nonce so inline scripts are allowed', async () => {
    // Regression net for the failure mode this header set invites: a static
    // `script-src 'self'` (or a page prerendered before the nonce existed)
    // blocks Next's inline RSC scripts and leaves the page blank.
    for (const route of ['/', '/signin', '/setup']) {
      const res = await fetch(`${server!.baseUrl}${route}`);
      const csp = res.headers.get('content-security-policy') ?? '';
      const nonce = /'nonce-([A-Za-z0-9+/=_-]+)'/.exec(csp)?.[1];
      expect(nonce, `${route} CSP has no nonce`).toBeTruthy();

      const html = await res.text();
      const inline = [...html.matchAll(/<script[^>]*>/g)]
        .map((m) => m[0])
        .filter((tag) => !tag.includes('src='));
      expect(inline.length, `${route} has no inline scripts to check`).toBeGreaterThan(0);
      expect(
        inline.filter((tag) => tag.includes(`nonce="${nonce}"`)).length,
        `${route} inline scripts missing the nonce`,
      ).toBe(inline.length);
    }
  });

  it('hydrates a real page with no CSP violations in the console', async () => {
    await ui!.page.goto(`${server!.baseUrl}/signin`);
    await expectVisible(ui!.page.getByRole('button', { name: 'Sign in', exact: true }));
    const violations = ui!.consoleLines.filter((line) => /Content Security Policy/i.test(line));
    expect(violations).toEqual([]);
  });
});
