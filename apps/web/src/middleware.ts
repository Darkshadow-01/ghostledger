import { NextResponse, type NextRequest } from 'next/server';

/**
 * HARDENING-AUDIT.md P1-6: the app shipped zero security headers.
 *
 * CSP lives here rather than in next.config headers() because Next.js App
 * Router renders its RSC payload as *inline* scripts, so a static
 * `script-src 'self'` blocks hydration and leaves every page blank (measured).
 * A per-request nonce keeps `script-src 'self'` meaningful: Next reads the
 * header back (next/dist/server/render.js) and stamps the nonce onto its own
 * <script> tags, so same-origin scripts run, injected inline scripts do not.
 *
 * style-src keeps 'unsafe-inline' because Next injects <style> tags inline;
 * doing better would mean adopting styled-jsx nonces (plan T6).
 */
const CONTENT_SECURITY_POLICY = [
  "default-src 'self'",
  "script-src 'self' 'nonce-%NONCE%'",
  "style-src 'self' 'unsafe-inline'",
  "img-src 'self' data:",
  "object-src 'none'",
  "base-uri 'self'",
  "frame-ancestors 'none'",
];

/** Per-request CSP; `isDev` is the only branch so prod output stays audited-verbatim. */
export function buildCsp(nonce: string, isDev: boolean): string {
  const directives = [...CONTENT_SECURITY_POLICY];
  if (isDev) {
    // next dev wraps modules in eval'd source maps; without 'unsafe-eval'
    // the browser kills all client JS and pages never hydrate (measured —
    // submit buttons stayed disabled). Prod never evals, so never leaks.
    directives[1] += " 'unsafe-eval'";
  }
  return directives.join('; ').replace('%NONCE%', nonce);
}

export function middleware(request: NextRequest): NextResponse {
  // Unpredictable per response — a static nonce would be reusable by an attacker.
  const nonce = crypto.randomUUID().replaceAll('-', '');
  const csp = buildCsp(nonce, process.env.NODE_ENV === 'development');

  // Next reads the CSP off the *request* to stamp the nonce onto its own
  // inline scripts (next/dist/server/render.js:412); the browser reads it
  // off the response. Both are required.
  const requestHeaders = new Headers(request.headers);
  requestHeaders.set('Content-Security-Policy', csp);

  const response = NextResponse.next({ request: { headers: requestHeaders } });
  response.headers.set('Content-Security-Policy', csp);
  response.headers.set('X-Content-Type-Options', 'nosniff');
  response.headers.set('X-Frame-Options', 'DENY');
  response.headers.set('Referrer-Policy', 'no-referrer');
  response.headers.set('Permissions-Policy', 'camera=(), microphone=(), geolocation=()');
  return response;
}

export const config = {
  // Everything the browser can render or execute; skip Next's own build
  // assets, which are static files served with 'self'.
  matcher: ['/((?!_next/static|_next/image|favicon.ico).*)'],
};
