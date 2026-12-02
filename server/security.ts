import crypto from 'node:crypto';
import type { NextFunction, Request, Response } from 'express';
import type { ServerEnvConfig } from './env.ts';
import type { SecuritySeverity } from './db.ts';

export const SESSION_COOKIE_NAME = 'gl_session';
export const PRE_CSRF_COOKIE_NAME = 'gl_csrf_seed';

export type SecurityLogFn = (params: {
  userId?: string | null;
  eventType: string;
  severity: SecuritySeverity;
  ipAddress: string;
  userAgent: string;
  summary: string;
}) => void;

export function getClientIp(req: Request): string {
  // Express resolves req.ip from the trust-proxy config; taking the leftmost
  // X-Forwarded-For entry here would let any client pick its rate-limit key.
  return req.ip || req.socket.remoteAddress || 'unknown';
}

export function getUserAgent(req: Request): string {
  return String(req.headers['user-agent'] || 'unknown');
}

export function isHttpsRequest(req: Request): boolean {
  if (req.secure) return true;
  const proto = req.headers['x-forwarded-proto'];
  if (typeof proto === 'string' && proto.split(',')[0].trim().toLowerCase() === 'https') {
    return true;
  }
  const forwarded = req.headers.forwarded;
  if (typeof forwarded === 'string' && /proto=https/i.test(forwarded)) {
    return true;
  }
  if (String(req.headers['x-forwarded-ssl'] || '').toLowerCase() === 'on') {
    return true;
  }
  const origin = req.headers.origin;
  if (typeof origin === 'string' && origin.startsWith('https://')) {
    return true;
  }
  const referer = req.headers.referer;
  if (typeof referer === 'string' && referer.startsWith('https://')) {
    return true;
  }
  // Deliberately no "host is not localhost ⇒ HTTPS" heuristic: a plain-HTTP
  // LAN/tunnel request must stay HTTP or the cookie is issued with `Secure`
  // and the browser silently drops it.
  return false;
}

export function parseCookies(req: Request): Record<string, string> {
  const header = req.headers.cookie;
  const out: Record<string, string> = {};
  if (!header) return out;
  for (const part of header.split(';')) {
    const idx = part.indexOf('=');
    if (idx <= 0) continue;
    const key = part.slice(0, idx).trim();
    const val = part.slice(idx + 1).trim();
    try {
      out[key] = decodeURIComponent(val);
    } catch {
      out[key] = val;
    }
  }
  return out;
}

function buildCookieString(
  name: string,
  value: string,
  maxAgeSeconds: number,
  partitioned: boolean
): string {
  const parts = [
    `${name}=${encodeURIComponent(value)}`,
    'Path=/',
    'HttpOnly',
    `Max-Age=${maxAgeSeconds}`,
  ];
  if (partitioned) {
    parts.push('Secure', 'SameSite=None', 'Partitioned');
  } else {
    parts.push('SameSite=Lax');
  }
  return parts.join('; ');
}

export function formatCookieFlags(
  req: Request,
  name: string,
  value: string,
  maxAgeSeconds: number
): string {
  const https = isHttpsRequest(req);
  const crossSiteIframe = req.headers['sec-fetch-site'] === 'cross-site';
  return buildCookieString(name, value, maxAgeSeconds, https || crossSiteIframe);
}

/**
 * Clearing must match the attributes used when the cookie was set, and those depend on the
 * request context (Secure/SameSite=None/Partitioned vs SameSite=Lax). The partitioned form
 * lives in a separate jar, so emit both variants: whichever jar holds it gets deleted.
 */
export function formatCookieClearFlags(name: string): string[] {
  return [
    buildCookieString(name, '', 0, true),
    buildCookieString(name, '', 0, false),
  ];
}

export function signPreCsrfToken(seed: string, secret: Buffer): string {
  return crypto.createHmac('sha256', secret).update(seed).digest('hex');
}

export function issueStatelessPreCsrfToken(secret: Buffer): string {
  const ts = Date.now().toString(36);
  const nonce = crypto.randomBytes(16).toString('hex');
  const payload = `${ts}.${nonce}`;
  const sig = crypto.createHmac('sha256', secret).update(`pre-csrf:${payload}`).digest('hex');
  return `${payload}.${sig}`;
}

export function verifyStatelessPreCsrfToken(
  token: string,
  secret: Buffer,
  maxAgeMs = 12 * 60 * 60 * 1000
): boolean {
  const parts = token.split('.');
  if (parts.length !== 3) return false;
  const [tsRaw, nonce, sig] = parts;
  if (!tsRaw || !nonce || !sig || nonce.length < 16) return false;
  const issuedAt = Number.parseInt(tsRaw, 36);
  if (!Number.isFinite(issuedAt)) return false;
  const age = Date.now() - issuedAt;
  if (age < -60_000 || age > maxAgeMs) return false;
  const expected = crypto
    .createHmac('sha256', secret)
    .update(`pre-csrf:${tsRaw}.${nonce}`)
    .digest('hex');
  return safeEqualHex(sig, expected);
}

export function safeEqualHex(a: string, b: string): boolean {
  if (!a || !b || a.length !== b.length) return false;
  return crypto.timingSafeEqual(Buffer.from(a, 'utf8'), Buffer.from(b, 'utf8'));
}

const EXPOSED_PATH_PATTERNS: RegExp[] = [
  /(^|\/)\./, // Any dotfile or hidden directory (.env, .git, .aistudio, .data, .DS_Store)
  /\.\./, // Path traversal segments
  /\.(db|db-wal|db-shm|sqlite|sqlite3|sql|bak|swp|log)$/i,
  /^\/(server\.ts|server\/|package\.json|package-lock\.json|bun\.lock|tsconfig\.json|vite\.config\.ts|tasks\/|metadata\.json)/i,
];

// allowViteDevDeps: Vite prebundles live in the dot-dir node_modules/.vite, which the
// dotfile pattern would otherwise block and leave the SPA with an empty #app.
export function exposedFileGuard(logEvent: SecurityLogFn, allowViteDevDeps = false) {
  return (req: Request, res: Response, next: NextFunction): void => {
    const rawUrl = req.originalUrl || req.url || req.path;
    let decoded = rawUrl;
    try {
      decoded = decodeURIComponent(rawUrl);
    } catch {
      logEvent({
        eventType: 'exposed_file_probe',
        severity: 'warning',
        ipAddress: getClientIp(req),
        userAgent: getUserAgent(req),
        summary: 'Blocked malformed URI probe',
      });
      res.status(404).end();
      return;
    }

    const pathOnly = decoded.split('?')[0].replace(/\\/g, '/');
    const isViteDevDeps =
      allowViteDevDeps &&
      pathOnly.startsWith('/node_modules/.vite/') &&
      !pathOnly.includes('..') &&
      !pathOnly
        .slice('/node_modules/.vite/'.length)
        .split('/')
        .some((seg) => seg.startsWith('.')) &&
      !/\.(db|db-wal|db-shm|sqlite|sqlite3|sql|bak|swp|log)$/i.test(pathOnly);
    // Allow Vite internal virtual endpoints such as /@vite/client or /@fs/... ONLY in non-hidden safe checks;
    // note /.well-known is not used, and /src/ is served by Vite dev middleware (no dotfiles inside /src).
    // RFC 9116: this one dotfile is public by design. Every other dotfile stays blocked.
    const isPublicWellKnown = pathOnly === '/.well-known/security.txt';
    if (
      decoded.includes('\0') ||
      (!isPublicWellKnown && !isViteDevDeps && EXPOSED_PATH_PATTERNS.some((rx) => rx.test(pathOnly)))
    ) {
      logEvent({
        eventType: 'exposed_file_probe',
        severity: 'warning',
        ipAddress: getClientIp(req),
        userAgent: getUserAgent(req),
        summary: `Blocked probe for restricted path: ${pathOnly.slice(0, 120)}`,
      });
      res.status(404).json({ error: 'Not found.' });
      return;
    }

    next();
  };
}

export function httpsEnforcementMiddleware(env: ServerEnvConfig) {
  return (req: Request, res: Response, next: NextFunction): void => {
    if (!env.enforceHttps) {
      next();
      return;
    }
    const host = req.headers.host || '';
    const isLoopback = /^(localhost|127\.0\.0\.1)(:\d+)?$/i.test(host);
    if (isLoopback || isHttpsRequest(req)) {
      next();
      return;
    }
    // Redirect only to the configured canonical origin: Host and
    // X-Forwarded-Host are attacker-controlled and must not decide where a
    // user (or their reset link) is sent.
    if (env.appUrl && (req.method === 'GET' || req.method === 'HEAD')) {
      res.redirect(301, `${env.appUrl}${req.originalUrl}`);
      return;
    }
    res.status(426).json({ error: 'HTTPS is required.' });
  };
}

export function securityHeadersMiddleware(env: ServerEnvConfig) {
  return (req: Request, res: Response, next: NextFunction): void => {
    res.removeHeader('X-Powered-By');
    res.setHeader('X-Content-Type-Options', 'nosniff');
    res.setHeader('Referrer-Policy', 'no-referrer');
    res.setHeader(
      'Permissions-Policy',
      'camera=(), microphone=(), geolocation=(), payment=(), usb=()'
    );
    res.setHeader('Cross-Origin-Opener-Policy', 'same-origin-allow-popups');
    res.setHeader('X-Permitted-Cross-Domain-Policies', 'none');

    if (isHttpsRequest(req)) {
      res.setHeader('Strict-Transport-Security', 'max-age=31536000; includeSubDomains');
    }

    const scriptSrc = env.isProduction
      ? "script-src 'self'"
      : "script-src 'self' 'unsafe-inline'";
    const connectSrc = env.isProduction
      ? "connect-src 'self'"
      : "connect-src 'self' ws: wss:";
    // Production refuses framing outright. Dev keeps same-origin so the app can be
    // previewed inside tooling; no third-party origin is ever trusted (the vault key
    // lives in page memory, so a hostile frame is a total compromise).
    const frameAncestors = env.isProduction ? "frame-ancestors 'none'" : "frame-ancestors 'self'";

    res.setHeader(
      'Content-Security-Policy',
      [
        "default-src 'self'",
        scriptSrc,
        "style-src 'self' 'unsafe-inline'",
        "img-src 'self' data: blob:",
        "font-src 'self' data:",
        connectSrc,
        "object-src 'none'",
        "base-uri 'self'",
        "form-action 'self'",
        "require-trusted-types-for 'script'",
        // Svelte 5 creates its own policy at boot; the policy name is the allowlist.
        'trusted-types ghostledger svelte-trusted-html',
        frameAncestors,
      ].join('; ')
    );

    next();
  };
}

export function strictCorsMiddleware(env: ServerEnvConfig, logEvent: SecurityLogFn) {
  return (req: Request, res: Response, next: NextFunction): void => {
    const originHeader = req.headers.origin;
    if (!originHeader) {
      next();
      return;
    }

    const forwardedHost =
      typeof req.headers['x-forwarded-host'] === 'string'
        ? req.headers['x-forwarded-host'].split(',')[0].trim()
        : '';
    const requestHost = forwardedHost || req.headers.host || '';
    const sameOriginHttps = requestHost ? `https://${requestHost}` : '';
    const sameOriginHttp = requestHost ? `http://${requestHost}` : '';

    const isAllowed =
      env.allowedOrigins.includes(originHeader) ||
      originHeader === sameOriginHttps ||
      (!env.isProduction && originHeader === sameOriginHttp);

    if (!isAllowed) {
      if (req.path.startsWith('/api/')) {
        logEvent({
          eventType: 'cors_blocked',
          severity: 'warning',
          ipAddress: getClientIp(req),
          userAgent: getUserAgent(req),
          summary: `Blocked unauthorized CORS origin: ${originHeader.slice(0, 120)}`,
        });
        res.status(403).json({ error: 'Cross-origin request blocked by CORS policy.' });
        return;
      }
      next();
      return;
    }

    res.setHeader('Access-Control-Allow-Origin', originHeader);
    res.setHeader('Vary', 'Origin');
    res.setHeader('Access-Control-Allow-Credentials', 'true');
    res.setHeader('Access-Control-Allow-Methods', 'GET, POST, PUT, PATCH, DELETE, OPTIONS');
    res.setHeader('Access-Control-Allow-Headers', 'Content-Type, X-CSRF-Token');

    if (req.method === 'OPTIONS') {
      res.status(204).end();
      return;
    }
    next();
  };
}

export function createRateLimiter(options: {
  windowMs: number;
  max: number;
  bucketName: string;
  logEvent: SecurityLogFn;
}) {
  const hits = new Map<string, number[]>();

  return (req: Request, res: Response, next: NextFunction): void => {
    const ip = getClientIp(req);
    const key = `${options.bucketName}:${ip}`;
    const now = Date.now();
    const cutoff = now - options.windowMs;
    const prev = (hits.get(key) || []).filter((ts) => ts > cutoff);

    if (prev.length >= options.max) {
      const oldest = prev[0];
      const retryAfter = Math.max(1, Math.ceil((oldest + options.windowMs - now) / 1000));
      res.setHeader('Retry-After', String(retryAfter));
      options.logEvent({
        eventType: 'rate_limited',
        severity: 'warning',
        ipAddress: ip,
        userAgent: getUserAgent(req),
        summary: `Rate limit triggered on ${options.bucketName} (${options.max} req / ${Math.round(options.windowMs / 1000)}s)`,
      });
      res.status(429).json({
        error: `Too many requests. Please wait ${retryAfter} seconds before trying again.`,
      });
      return;
    }

    prev.push(now);
    hits.set(key, prev);

    if (hits.size > 2000) {
      for (const [entryKey, timestamps] of hits.entries()) {
        if (timestamps.every((ts) => ts <= cutoff)) {
          hits.delete(entryKey);
        }
      }
    }

    next();
  };
}

export function verifyRequestOriginMatchesHost(req: Request): boolean {
  const forwardedHost =
    typeof req.headers['x-forwarded-host'] === 'string'
      ? req.headers['x-forwarded-host'].split(',')[0].trim()
      : '';
  const host = (forwardedHost || req.headers.host || '').toLowerCase();
  if (!host) return false;
  const origin = req.headers.origin;
  if (typeof origin === 'string') {
    try {
      return new URL(origin).host.toLowerCase() === host;
    } catch {
      return false;
    }
  }
  const referer = req.headers.referer;
  if (typeof referer === 'string') {
    try {
      return new URL(referer).host.toLowerCase() === host;
    } catch {
      return false;
    }
  }
  return true;
}

export function validateHttpsProfileUrl(rawUrl: string): boolean {
  const trimmed = rawUrl.trim();
  if (!trimmed) return true;
  try {
    const parsed = new URL(trimmed);
    return parsed.protocol === 'https:';
  } catch {
    return false;
  }
}