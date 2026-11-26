import { describe, it, expect } from 'vitest';
import { buildCsp } from './middleware';

/**
 * Regression: T6's strict nonce CSP blocked `eval`, which next dev needs for
 * its eval-based source maps — so in `pnpm dev` every page rendered SSR HTML
 * with a dead client (React never hydrated, submit buttons never enabled).
 * E2E runs `next start` (prod, no eval), which is why all gates stayed green.
 *
 * Dev must allow eval; production must never leak it.
 */
describe('CSP builder (dev hydration)', () => {
  it("allows 'unsafe-eval' in development so next dev can hydrate", () => {
    const csp = buildCsp('testnonce', true);
    expect(csp).toContain("script-src 'self' 'nonce-testnonce' 'unsafe-eval'");
    // The rest of the directives stay intact in dev.
    expect(csp).toContain("default-src 'self'");
    expect(csp).toContain("frame-ancestors 'none'");
  });

  it("keeps production strict — no 'unsafe-eval'", () => {
    const csp = buildCsp('testnonce', false);
    expect(csp).toContain("script-src 'self' 'nonce-testnonce'");
    expect(csp).not.toContain('unsafe-eval');
  });

  it('produces the audited directive set verbatim in production', () => {
    expect(buildCsp('N', false)).toBe(
      [
        "default-src 'self'",
        "script-src 'self' 'nonce-N'",
        "style-src 'self' 'unsafe-inline'",
        "img-src 'self' data:",
        "object-src 'none'",
        "base-uri 'self'",
        "frame-ancestors 'none'",
      ].join('; '),
    );
  });
});
