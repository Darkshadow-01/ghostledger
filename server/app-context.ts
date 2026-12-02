import type { Express, NextFunction, Request, RequestHandler, Response } from 'express';
import {
  createRateLimiter,
  formatCookieFlags,
  getClientIp,
  getUserAgent,
  issueStatelessPreCsrfToken,
  parseCookies,
  PRE_CSRF_COOKIE_NAME,
  safeEqualHex,
  SESSION_COOKIE_NAME,
  signPreCsrfToken,
  verifyRequestOriginMatchesHost,
  verifyStatelessPreCsrfToken,
} from './security.ts';
import type { DbMfaRow, DbSessionRow, DbUserRow, GhostLedgerStore } from './db.ts';
import type { ServerEnvConfig } from './env.ts';
import { decryptMfaSecret, encryptMfaSecret } from './mfa-secret.ts';
import { base32Encode } from './totp.ts';
import type { createMailer } from './mailer.ts';

export interface AuthenticatedRequest extends Request {
  authSession?: DbSessionRow;
  authUser?: DbUserRow;
}

export type AsyncRouteHandler = (req: Request, res: Response) => Promise<unknown>;

/**
 * Express 4 does not await route handlers, so a rejection inside an async handler becomes an
 * unhandled rejection (process crash) instead of a 500. Route async handlers through here.
 */
export const asyncRoute =
  (handler: AsyncRouteHandler) =>
  (req: Request, res: Response, next: NextFunction): void => {
    void Promise.resolve(handler(req, res)).catch(next);
  };

export function isValidEmail(email: string): boolean {
  const normalized = email.trim().toLowerCase();
  return (
    normalized.length >= 5 &&
    normalized.length <= 254 &&
    /^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(normalized)
  );
}

export function parseJsonStringField(raw: unknown, maxLen: number): string | null {
  if (typeof raw !== 'string') return null;
  if (raw.length === 0 || raw.length > maxLen) return null;
  try {
    JSON.parse(raw);
    return raw;
  } catch {
    return null;
  }
}

export const normalizeRecoveryCode = (code: string): string =>
  code.replace(/[^a-zA-Z0-9]/g, '').toUpperCase();

/**
 * Decrypts the stored TOTP seed for use (P0-2). Legacy plaintext rows are
 * rewritten encrypted on first read. Returns null when decryption fails
 * (tampered row or rotated key) — callers treat that as an invalid code, never
 * a 500, so recovery codes remain the account's escape hatch.
 */
export function readMfaPlain(store: GhostLedgerStore, mfa: DbMfaRow, key: Buffer): string | null {
  try {
    const { plainB64, legacy } = decryptMfaSecret(mfa.secret_b64, key);
    if (legacy) store.rewriteMfaSecret(mfa.user_id, encryptMfaSecret(plainB64, key));
    return base32Encode(Buffer.from(plainB64, 'base64'));
  } catch {
    return null;
  }
}

export interface SanitizedUser {
  id: string;
  email: string;
  accountEnvelope: string | null;
  vaultEnvelope: string | null;
}

/**
 * Everything a route module needs from `startServer`. Keeping the helpers here
 * means a route file never re-derives CSRF or session logic.
 */
export function createServerContext(params: {
  app: Express;
  env: ServerEnvConfig;
  store: GhostLedgerStore;
  logEvent: (event: Parameters<GhostLedgerStore['logSecurityEvent']>[0]) => void;
  mailer: ReturnType<typeof createMailer>;
}) {
  const { app, env, store, logEvent, mailer } = params;

  const apiRateLimiter = createRateLimiter({
    windowMs: 60 * 1000,
    max: 180,
    bucketName: 'api_general',
    logEvent,
  });
  const authRateLimiter = createRateLimiter({
    windowMs: 15 * 60 * 1000,
    max: 12,
    bucketName: 'api_auth',
    logEvent,
  });
  // Dedicated bucket for the MFA challenge: guessing a 6-digit code must cost more than
  // the sign-in bucket can absorb without locking legitimate users out of password login.
  const mfaRateLimiter = createRateLimiter({
    windowMs: 15 * 60 * 1000,
    max: 10,
    bucketName: 'api_mfa',
    logEvent,
  });
  const exposureRateLimiter = createRateLimiter({
    windowMs: 60 * 1000,
    max: 10,
    bucketName: 'api_exposure',
    logEvent,
  });

  function ensurePreCsrfCookie(req: Request, res: Response): string {
    const cookies = parseCookies(req);
    const existingSeed = cookies[PRE_CSRF_COOKIE_NAME];
    if (existingSeed && existingSeed.length >= 32) {
      return signPreCsrfToken(existingSeed, env.sessionSecret);
    }
    const token = issueStatelessPreCsrfToken(env.sessionSecret);
    const seed = token.split('.').slice(0, 2).join('.');
    res.append('Set-Cookie', formatCookieFlags(req, PRE_CSRF_COOKIE_NAME, seed, 24 * 60 * 60));
    return token;
  }

  function resolveSession(req: Request): { session: DbSessionRow; user: DbUserRow } | null {
    const cookies = parseCookies(req);
    const rawSession = cookies[SESSION_COOKIE_NAME];
    if (!rawSession) return null;
    return store.findValidSession(rawSession);
  }

  function verifyCsrfAndOrigin(
    req: Request,
    res: Response,
    activeSession: DbSessionRow | null
  ): boolean {
    if (!verifyRequestOriginMatchesHost(req)) {
      logEvent({
        userId: activeSession?.user_id ?? null,
        eventType: 'csrf_blocked',
        severity: 'warning',
        ipAddress: getClientIp(req),
        userAgent: getUserAgent(req),
        summary: `Blocked mutating request with mismatched Origin/Referer on ${req.path}`,
      });
      res.status(403).json({ error: 'Request origin verification failed.' });
      return false;
    }

    const headerToken = String(req.headers['x-csrf-token'] || '');
    if (activeSession) {
      if (!safeEqualHex(headerToken, activeSession.csrf_token)) {
        logEvent({
          userId: activeSession.user_id,
          eventType: 'csrf_blocked',
          severity: 'warning',
          ipAddress: getClientIp(req),
          userAgent: getUserAgent(req),
          summary: `Blocked invalid session CSRF token on ${req.path}`,
        });
        res.status(403).json({ error: 'Invalid CSRF token. Refresh and retry.' });
        return false;
      }
      return true;
    }

    const cookies = parseCookies(req);
    const seed = cookies[PRE_CSRF_COOKIE_NAME] || '';
    if (seed) {
      const expectedLegacy = signPreCsrfToken(seed, env.sessionSecret);
      const expectedBound = `${seed}.${signPreCsrfToken(`pre-csrf:${seed}`, env.sessionSecret)}`;
      if (safeEqualHex(headerToken, expectedLegacy) || safeEqualHex(headerToken, expectedBound)) {
        return true;
      }
    } else if (
      (req.headers.origin || req.headers.referer) &&
      verifyStatelessPreCsrfToken(headerToken, env.sessionSecret)
    ) {
      return true;
    }

    logEvent({
      eventType: 'csrf_blocked',
      severity: 'warning',
      ipAddress: getClientIp(req),
      userAgent: getUserAgent(req),
      summary: `Blocked invalid pre-auth CSRF token on ${req.path}`,
    });
    res.status(403).json({ error: 'Invalid or missing CSRF token. Reload the page and retry.' });
    return false;
  }

  function requireAuth(req: AuthenticatedRequest, res: Response, next: NextFunction): void {
    const resolved = resolveSession(req);
    if (!resolved) {
      res.status(401).json({ error: 'Authentication required.' });
      return;
    }
    req.authSession = resolved.session;
    req.authUser = resolved.user;
    if (req.method !== 'GET' && req.method !== 'HEAD') {
      if (!verifyCsrfAndOrigin(req, res, resolved.session)) {
        return;
      }
    }
    next();
  }

  function requirePreAuthCsrf(req: Request, res: Response, next: NextFunction): void {
    const resolved = resolveSession(req);
    if (!verifyCsrfAndOrigin(req, res, resolved?.session ?? null)) {
      return;
    }
    next();
  }

  function issueAuthenticatedCookie(
    req: Request,
    res: Response,
    userId: string
  ): { csrfToken: string; expiresAt: number } {
    const created = store.createSession({
      userId,
      ipAddress: getClientIp(req),
      userAgent: getUserAgent(req),
    });
    res.append(
      'Set-Cookie',
      formatCookieFlags(req, SESSION_COOKIE_NAME, created.rawToken, 7 * 24 * 60 * 60)
    );
    return { csrfToken: created.csrfToken, expiresAt: created.expiresAt };
  }

  function sanitizeUserResponse(user: DbUserRow): SanitizedUser {
    return {
      id: user.id,
      email: user.email,
      accountEnvelope: user.account_envelope,
      vaultEnvelope: user.vault_envelope,
    };
  }

  return {
    app,
    env,
    store,
    logEvent,
    mailer,
    apiRateLimiter,
    authRateLimiter,
    mfaRateLimiter,
    exposureRateLimiter,
    ensurePreCsrfCookie,
    resolveSession,
    verifyCsrfAndOrigin,
    requireAuth,
    requirePreAuthCsrf,
    issueAuthenticatedCookie,
    sanitizeUserResponse,
  };
}

export type ServerContext = ReturnType<typeof createServerContext>;
export type { RequestHandler };
