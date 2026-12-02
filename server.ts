import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import express, { type NextFunction, type Request, type Response } from 'express';
import { GhostLedgerStore, sha256HexServer, verifySecretScrypt, type DbMfaRow, type DbSessionRow, type DbUserRow } from './server/db.ts';
import { loadServerEnv } from './server/env.ts';
import { createMailer } from './server/mailer.ts';
import { decryptMfaSecret, encryptMfaSecret } from './server/mfa-secret.ts';
import { dispatchDueRecheckDigests } from './server/scheduler.ts';
import { base32Decode, base32Encode, buildOtpauthUri, generateTotpSecret, verifyTotp } from './server/totp.ts';
import { MAX_PASSWORD_LENGTH, MIN_PASSWORD_LENGTH } from './src/lib/auth-validation.ts';
import { lookupBreachesStateless } from './server/exposure.ts';
import {
  PRE_CSRF_COOKIE_NAME,
  SESSION_COOKIE_NAME,
  createRateLimiter,
  exposedFileGuard,
  formatCookieClearFlags,
  formatCookieFlags,
  getClientIp,
  getUserAgent,
  httpsEnforcementMiddleware,
  isHttpsRequest,
  issueStatelessPreCsrfToken,
  parseCookies,
  safeEqualHex,
  securityHeadersMiddleware,
  signPreCsrfToken,
  strictCorsMiddleware,
  verifyRequestOriginMatchesHost,
  verifyStatelessPreCsrfToken,
} from './server/security.ts';

interface AuthenticatedRequest extends Request {
  authSession?: DbSessionRow;
  authUser?: DbUserRow;
}

type AsyncRouteHandler = (req: Request, res: Response) => Promise<unknown>;

/**
 * Express 4 does not await route handlers, so a rejection inside an async handler becomes an
 * unhandled rejection (process crash) instead of a 500. Route async handlers through here.
 */
const asyncRoute =
  (handler: AsyncRouteHandler) =>
  (req: Request, res: Response, next: NextFunction): void => {
    void Promise.resolve(handler(req, res)).catch(next);
  };

function isValidEmail(email: string): boolean {
  const normalized = email.trim().toLowerCase();
  return normalized.length >= 5 && normalized.length <= 254 && /^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(normalized);
}

function parseJsonStringField(raw: unknown, maxLen: number): string | null {
  if (typeof raw !== 'string') return null;
  if (raw.length === 0 || raw.length > maxLen) return null;
  try {
    JSON.parse(raw);
    return raw;
  } catch {
    return null;
  }
}

/**
 * Decrypts the stored TOTP seed for use (P0-2). Legacy plaintext rows are
 * rewritten encrypted on first read. Returns null when decryption fails
 * (tampered row or rotated key) — callers treat that as an invalid code, never
 * a 500, so recovery codes remain the account's escape hatch.
 */
function readMfaPlain(store: GhostLedgerStore, mfa: DbMfaRow, key: Buffer): string | null {
  try {
    const { plainB64, legacy } = decryptMfaSecret(mfa.secret_b64, key);
    if (legacy) store.rewriteMfaSecret(mfa.user_id, encryptMfaSecret(plainB64, key));
    return base32Encode(Buffer.from(plainB64, 'base64'));
  } catch {
    return null;
  }
}

async function startServer(): Promise<void> {
  const env = loadServerEnv();
  const store = new GhostLedgerStore(env.dbPath);

  if (env.suspiciousViteVars.length > 0) {
    console.warn(
      `[GhostLedger Env Check] Warning: client-exposed VITE_* variable matches secret naming pattern: ${env.suspiciousViteVars.join(', ')}`
    );
  }

  const logEvent = store.logSecurityEvent.bind(store);
  const mailer = createMailer(env);

  if (mailer.kind === 'null') {
    console.warn(
      '[GhostLedger] No mail transport configured (set SMTP_URL or MAIL_OUTBOX_PATH): password reset emails will NOT be delivered.'
    );
  } else {
    // Opt-in recheck digest (Stage 2.6 Wave B): 15-minute tick, unref'd so tests
    // and shutdown are unaffected. Only a configured transport can ever send.
    const digestTimer = setInterval(() => {
      void dispatchDueRecheckDigests({ store, mailer, appUrl: env.appUrl }).catch((err) => {
        logEvent({
          userId: null,
          eventType: 'recheck_digest_failed',
          severity: 'warning',
          ipAddress: '127.0.0.1',
          userAgent: 'scheduler',
          summary: `Recheck digest tick failed: ${err instanceof Error ? err.message : String(err)}`,
        });
      });
    }, 15 * 60_000);
    digestTimer.unref();
  }

  const app = express();
  app.disable('x-powered-by');
  app.set('trust proxy', env.trustProxy);

  // 1. HTTPS enforcement & proxy protocol check
  app.use(httpsEnforcementMiddleware(env));

  // RFC 9116: served explicitly because the dotfile guard and express.static both
  // refuse hidden paths; this is the only one that is public by design.
  app.get('/.well-known/security.txt', (_req: Request, res: Response) => {
    const base = env.isProduction ? 'dist' : 'public';
    res
      .type('text/plain')
      .sendFile(path.resolve(process.cwd(), base, '.well-known', 'security.txt'));
  });

  // 2. Exposed-file & traversal blocker (.env, .git, .db, server files, tasks)
  app.use(exposedFileGuard(logEvent, !env.isProduction));

  // 3. Hardened HTTP security headers (CSP, HSTS, nosniff, Referrer-Policy, Permissions-Policy)
  app.use(securityHeadersMiddleware(env));

  // 4. Strict origin-allowlist CORS
  app.use(strictCorsMiddleware(env, logEvent));

  // 5. Bounded JSON parser
  app.use(express.json({ limit: '8mb' }));

  // 6. Rate limiters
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
  app.use('/api', apiRateLimiter);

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

  function issueAuthenticatedCookie(req: Request, res: Response, userId: string): {
    csrfToken: string;
    expiresAt: number;
  } {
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

  function sanitizeUserResponse(user: DbUserRow) {
    return {
      id: user.id,
      email: user.email,
      accountEnvelope: user.account_envelope,
      vaultEnvelope: user.vault_envelope,
    };
  }

  // Health & security posture endpoint (never leaks secrets)
  app.get('/api/health', (_req: Request, res: Response) => {
    res.json({
      ok: true,
      httpsEnforced: env.enforceHttps,
      securityHeaders: true,
      parameterizedSql: true,
      rateLimiting: true,
      envClean: env.suspiciousViteVars.length === 0,
    });
  });

  // Session bootstrap & CSRF token issuance
  app.get('/api/auth/session', (req: Request, res: Response) => {
    const resolved = resolveSession(req);
    if (!resolved) {
      const csrfToken = ensurePreCsrfCookie(req, res);
      res.json({
        authenticated: false,
        csrfToken,
      });
      return;
    }

    res.json({
      authenticated: true,
      csrfToken: resolved.session.csrf_token,
      user: sanitizeUserResponse(resolved.user),
    });
  });

  // Sign up
  app.post('/api/auth/signup', authRateLimiter, requirePreAuthCsrf, asyncRoute(async (req: Request, res: Response) => {
    const body = req.body as Record<string, unknown>;
    const email = typeof body.email === 'string' ? body.email.trim().toLowerCase() : '';
    const password = typeof body.password === 'string' ? body.password : '';
    const recoveryVerifier = typeof body.recoveryVerifier === 'string' ? body.recoveryVerifier : '';
    const accountEnvelope = parseJsonStringField(body.accountEnvelope, 16_384);
    const vaultEnvelope = parseJsonStringField(body.vaultEnvelope, 6_000_000);

    if (!isValidEmail(email)) {
      res.status(400).json({ error: 'Enter a valid email address.' });
      return;
    }
    if (password.length < MIN_PASSWORD_LENGTH || password.length > MAX_PASSWORD_LENGTH) {
      res.status(400).json({ error: 'Password must be between 10 and 256 characters.' });
      return;
    }
    if (!recoveryVerifier || recoveryVerifier.length < 32 || !accountEnvelope || !vaultEnvelope) {
      res.status(400).json({ error: 'Encrypted vault payload is incomplete or malformed.' });
      return;
    }
    if (store.findUserByEmail(email)) {
      logEvent({
        eventType: 'auth_failed',
        severity: 'warning',
        ipAddress: getClientIp(req),
        userAgent: getUserAgent(req),
        summary: 'Duplicate account registration attempt blocked',
      });
      res.status(409).json({ error: 'An account with this email already exists. Sign in instead.' });
      return;
    }

    const user = await store.createUser({
      email,
      password,
      recoveryVerifier,
      accountEnvelope,
      vaultEnvelope,
    });
    const issued = issueAuthenticatedCookie(req, res, user.id);

    logEvent({
      userId: user.id,
      eventType: 'auth_success',
      severity: 'info',
      ipAddress: getClientIp(req),
      userAgent: getUserAgent(req),
      summary: 'Account created and initial HttpOnly session established',
    });

    res.status(201).json({
      authenticated: true,
      csrfToken: issued.csrfToken,
      user: sanitizeUserResponse(user),
    });
  }));

  // Sign in
  app.post('/api/auth/signin', authRateLimiter, requirePreAuthCsrf, asyncRoute(async (req: Request, res: Response) => {
    const body = req.body as Record<string, unknown>;
    const email = typeof body.email === 'string' ? body.email.trim().toLowerCase() : '';
    const password = typeof body.password === 'string' ? body.password : '';

    if (!isValidEmail(email) || !password) {
      res.status(400).json({ error: 'Enter your email and password.' });
      return;
    }

    const user = store.findUserByEmail(email);
    if (!user || !(await verifySecretScrypt(password, user.password_hash))) {
      logEvent({
        userId: user?.id ?? null,
        eventType: 'auth_failed',
        severity: 'warning',
        ipAddress: getClientIp(req),
        userAgent: getUserAgent(req),
        summary: user
          ? 'Failed sign-in attempt (invalid password)'
          : 'Failed sign-in attempt for unrecognized email',
      });
      res.status(401).json({ error: 'Invalid email or password.' });
      return;
    }

    // Second factor gates session issuance: no cookie, no envelopes until the challenge passes.
    const mfa = store.getMfaRecord(user.id);
    if (mfa && mfa.enabled_at !== null) {
      const challenge = store.createMfaChallenge(user.id);
      logEvent({
        userId: user.id,
        eventType: 'mfa_challenge_issued',
        severity: 'info',
        ipAddress: getClientIp(req),
        userAgent: getUserAgent(req),
        summary: 'Password verified; second factor required before session issuance',
      });
      res.json({
        mfaRequired: true,
        challengeToken: challenge.rawToken,
        expiresAt: challenge.expiresAt,
      });
      return;
    }

    const issued = issueAuthenticatedCookie(req, res, user.id);
    logEvent({
      userId: user.id,
      eventType: 'auth_success',
      severity: 'info',
      ipAddress: getClientIp(req),
      userAgent: getUserAgent(req),
      summary: 'Signed in via scrypt verification and HttpOnly cookie session',
    });

    res.json({
      authenticated: true,
      csrfToken: issued.csrfToken,
      user: sanitizeUserResponse(user),
    });
  }));

  // Sign out / Lock vault
  app.post('/api/auth/signout', requirePreAuthCsrf, (req: Request, res: Response) => {
    const cookies = parseCookies(req);
    const rawSession = cookies[SESSION_COOKIE_NAME];
    if (rawSession) {
      store.deleteSessionByRawToken(rawSession);
    }
    for (const cleared of formatCookieClearFlags(SESSION_COOKIE_NAME)) {
      res.append('Set-Cookie', cleared);
    }
    const csrfToken = ensurePreCsrfCookie(req, res);
    res.json({ authenticated: false, csrfToken });
  });

  // --- TOTP MFA --------------------------------------------------------------------------

  const normalizeRecoveryCode = (code: string): string =>
    code.replace(/[^a-zA-Z0-9]/g, '').toUpperCase();

  // Enroll: store the secret unverified. MFA only starts gating sign-in after `enable`
  // proves the user's authenticator actually produces matching codes.
  app.get('/api/auth/mfa', requireAuth, (req: AuthenticatedRequest, res: Response) => {
    const mfa = store.getMfaRecord(req.authUser!.id);
    res.json({ enabled: mfa !== undefined && mfa.enabled_at !== null });
  });

  app.post('/api/auth/mfa/setup', requireAuth, (req: AuthenticatedRequest, res: Response) => {
    const userId = req.authUser!.id;
    const existing = store.getMfaRecord(userId);
    if (existing && existing.enabled_at !== null) {
      res.status(409).json({ error: 'MFA is already enabled. Disable it first to re-enroll.' });
      return;
    }
    const secret = generateTotpSecret();
    store.saveMfaSecret(
      userId,
      encryptMfaSecret(Buffer.from(base32Decode(secret)).toString('base64'), env.mfaEncryptionKey)
    );
    const otpauthUri = buildOtpauthUri(secret, req.authUser!.email, 'GhostLedger');
    logEvent({
      userId,
      eventType: 'mfa_setup',
      severity: 'info',
      ipAddress: getClientIp(req),
      userAgent: getUserAgent(req),
      summary: 'TOTP authenticator enrolled but not yet verified',
    });
    // D3: manual secret + otpauth:// copy only — no QR renderer, no third-party service.
    res.json({ secret, otpauthUri });
  });

  app.post('/api/auth/mfa/enable', requireAuth, asyncRoute(async (req: AuthenticatedRequest, res: Response) => {
    const userId = req.authUser!.id;
    const mfa = store.getMfaRecord(userId);
    if (!mfa) {
      res.status(400).json({ error: 'Run MFA setup first.' });
      return;
    }
    if (mfa.enabled_at !== null) {
      res.status(409).json({ error: 'MFA is already enabled.' });
      return;
    }
    const code = typeof req.body.code === 'string' ? req.body.code.trim() : '';
    const secret = readMfaPlain(store, mfa, env.mfaEncryptionKey);
    if (!secret || !verifyTotp(secret, code)) {
      logEvent({
        userId,
        eventType: 'mfa_enable_failed',
        severity: 'warning',
        ipAddress: getClientIp(req),
        userAgent: getUserAgent(req),
        summary: 'MFA enable rejected: invalid TOTP code',
      });
      res.status(401).json({ error: 'That code is not valid. Check your authenticator app and try again.' });
      return;
    }

    // 10 codes, 50 bits each, returned exactly once and stored only as sha256 hashes.
    const codes: string[] = [];
    const hashes: string[] = [];
    for (let i = 0; i < 10; i += 1) {
      const ten = base32Encode(crypto.randomBytes(7)).slice(0, 10);
      const recoveryCode = `${ten.slice(0, 5)}-${ten.slice(5)}`;
      codes.push(recoveryCode);
      hashes.push(sha256HexServer(normalizeRecoveryCode(recoveryCode)));
    }
    store.enableMfa(userId, hashes);
    logEvent({
      userId,
      eventType: 'mfa_enabled',
      severity: 'info',
      ipAddress: getClientIp(req),
      userAgent: getUserAgent(req),
      summary: 'TOTP MFA enabled; 10 single-use recovery codes issued',
    });
    res.json({ recoveryCodes: codes });
  }));

  // Disabling MFA is account-security-sensitive: password proof required, not just a session.
  app.post('/api/auth/mfa/disable', requireAuth, asyncRoute(async (req: AuthenticatedRequest, res: Response) => {
    const password = typeof req.body.password === 'string' ? req.body.password : '';
    if (!password || !(await verifySecretScrypt(password, req.authUser!.password_hash))) {
      logEvent({
        userId: req.authUser!.id,
        eventType: 'mfa_disable_failed',
        severity: 'warning',
        ipAddress: getClientIp(req),
        userAgent: getUserAgent(req),
        summary: 'MFA disable rejected: invalid password',
      });
      res.status(401).json({ error: 'Password is incorrect.' });
      return;
    }
    store.disableMfa(req.authUser!.id);
    logEvent({
      userId: req.authUser!.id,
      eventType: 'mfa_disabled',
      severity: 'warning',
      ipAddress: getClientIp(req),
      userAgent: getUserAgent(req),
      summary: 'TOTP MFA disabled after password verification',
    });
    res.json({ ok: true });
  }));

  app.post('/api/auth/mfa/challenge', mfaRateLimiter, requirePreAuthCsrf, asyncRoute(async (req: Request, res: Response) => {
    const body = req.body as Record<string, unknown>;
    const challengeToken = typeof body.challengeToken === 'string' ? body.challengeToken : '';
    const found = store.findValidMfaChallenge(challengeToken);
    if (!found) {
      logEvent({
        userId: null,
        eventType: 'mfa_challenge_failed',
        severity: 'warning',
        ipAddress: getClientIp(req),
        userAgent: getUserAgent(req),
        summary: 'MFA challenge rejected: unknown, expired, or already-consumed token',
      });
      res.status(401).json({ error: 'This sign-in attempt expired. Sign in again.' });
      return;
    }
    const { challenge, user } = found;

    const recoveryCode = typeof body.recoveryCode === 'string' ? body.recoveryCode : '';
    if (recoveryCode) {
      const hash = sha256HexServer(normalizeRecoveryCode(recoveryCode));
      if (!store.consumeChallengeWithRecoveryCode(challenge.id, user.id, hash)) {
        logEvent({
          userId: user.id,
          eventType: 'mfa_challenge_failed',
          severity: 'warning',
          ipAddress: getClientIp(req),
          userAgent: getUserAgent(req),
          summary: 'MFA challenge rejected: invalid or already-used recovery code',
        });
        res.status(401).json({ error: 'That recovery code is not valid.' });
        return;
      }
    } else {
      const code = typeof body.code === 'string' ? body.code.trim() : '';
      const mfa = store.getMfaRecord(user.id);
      const secret = mfa ? readMfaPlain(store, mfa, env.mfaEncryptionKey) : null;
      if (!mfa || mfa.enabled_at === null || !secret || !verifyTotp(secret, code)) {
        logEvent({
          userId: user.id,
          eventType: 'mfa_challenge_failed',
          severity: 'warning',
          ipAddress: getClientIp(req),
          userAgent: getUserAgent(req),
          summary: 'MFA challenge rejected: invalid TOTP code',
        });
        res.status(401).json({ error: 'That code is not valid.' });
        return;
      }
      // Single-use: verify first, then consume — a replay loses the race below.
      if (!store.consumeMfaChallenge(challenge.id)) {
        res.status(401).json({ error: 'This sign-in attempt expired. Sign in again.' });
        return;
      }
    }

    const issued = issueAuthenticatedCookie(req, res, user.id);
    logEvent({
      userId: user.id,
      eventType: 'mfa_success',
      severity: 'info',
      ipAddress: getClientIp(req),
      userAgent: getUserAgent(req),
      summary: 'Signed in after second-factor verification',
    });
    res.json({
      authenticated: true,
      csrfToken: issued.csrfToken,
      user: sanitizeUserResponse(user),
    });
  }));

  // --- Session management ----------------------------------------------------------------

  app.get('/api/auth/sessions', requireAuth, (req: AuthenticatedRequest, res: Response) => {
    const rows = store.listSessions(req.authUser!.id);
    res.json({
      sessions: rows.map((row) => ({
        id: row.id,
        ip: row.ip_address,
        user_agent: row.user_agent,
        created_at: row.created_at,
        last_seen_at: row.last_seen_at,
        expires_at: row.expires_at,
        current: row.id === req.authSession!.id,
      })),
    });
  });

  app.delete('/api/auth/sessions/:id', requireAuth, (req: AuthenticatedRequest, res: Response) => {
    const sessionId = String(req.params.id);
    // Ownership is enforced in the query itself: a foreign id simply matches nothing -> 404.
    if (!store.deleteSessionById(req.authUser!.id, sessionId)) {
      res.status(404).json({ error: 'Session not found.' });
      return;
    }
    logEvent({
      userId: req.authUser!.id,
      eventType: 'session_revoked',
      severity: 'warning',
      ipAddress: getClientIp(req),
      userAgent: getUserAgent(req),
      summary: `Revoked session ${sessionId}`,
    });
    res.json({ ok: true });
  });

  app.delete('/api/auth/sessions', requireAuth, (req: AuthenticatedRequest, res: Response) => {
    const revoked = store.deleteOtherSessions(req.authUser!.id, req.authSession!.id);
    logEvent({
      userId: req.authUser!.id,
      eventType: 'sessions_revoked',
      severity: 'warning',
      ipAddress: getClientIp(req),
      userAgent: getUserAgent(req),
      summary: `Signed out ${revoked} other session(s)`,
    });
    res.json({ revoked });
  });

  // Fetch account envelope during offline recovery (requires recovery verifier proof)
  app.post('/api/auth/recover-offline', authRateLimiter, requirePreAuthCsrf, asyncRoute(async (req: Request, res: Response) => {
    const body = req.body as Record<string, unknown>;
    const email = typeof body.email === 'string' ? body.email.trim().toLowerCase() : '';
    const recoveryVerifier = typeof body.recoveryVerifier === 'string' ? body.recoveryVerifier : '';
    const stage = body.stage === 'commit' ? 'commit' : 'challenge';

    if (!isValidEmail(email) || recoveryVerifier.length < 32) {
      res.status(400).json({ error: 'Recovery key or account email could not be verified.' });
      return;
    }

    const user = store.findUserByEmail(email);
    if (!user || !(await verifySecretScrypt(recoveryVerifier, user.recovery_verifier_hash))) {
      logEvent({
        userId: user?.id ?? null,
        eventType: 'auth_failed',
        severity: 'warning',
        ipAddress: getClientIp(req),
        userAgent: getUserAgent(req),
        summary: 'Failed offline recovery key verification attempt',
      });
      res.status(401).json({ error: 'Recovery key or account email could not be verified.' });
      return;
    }

    if (stage === 'challenge') {
      res.json({
        verified: true,
        accountEnvelope: user.account_envelope,
        vaultEnvelope: user.vault_envelope,
      });
      return;
    }

    const newPassword = typeof body.newPassword === 'string' ? body.newPassword : '';
    const accountEnvelope = parseJsonStringField(body.accountEnvelope, 16_384);
    const vaultEnvelope = parseJsonStringField(body.vaultEnvelope, 6_000_000);
    if (newPassword.length < MIN_PASSWORD_LENGTH || !accountEnvelope || !vaultEnvelope) {
      res.status(400).json({ error: 'New password (min 10 chars) and valid vault payload required.' });
      return;
    }

    store.deleteUserSessions(user.id);
    await store.updateUserPasswordAndEnvelopes({
      userId: user.id,
      newPassword,
      accountEnvelope,
      vaultEnvelope,
    });
    const issued = issueAuthenticatedCookie(req, res, user.id);
    const refreshed = store.findUserById(user.id)!;

    logEvent({
      userId: user.id,
      eventType: 'password_changed',
      severity: 'info',
      ipAddress: getClientIp(req),
      userAgent: getUserAgent(req),
      summary: 'Password reset completed using verified offline recovery key',
    });

    res.json({
      authenticated: true,
      csrfToken: issued.csrfToken,
      user: sanitizeUserResponse(refreshed),
    });
  }));

  // Request 15-minute single-use password reset link.
  // The response is byte-identical for known and unknown addresses and never
  // carries the token: the link leaves the process only through the mailer,
  // after the response is sent (uniform timing, no SMTP latency on the request).
  app.post('/api/auth/reset-request', authRateLimiter, requirePreAuthCsrf, (req: Request, res: Response) => {
    const body = req.body as Record<string, unknown>;
    const email = typeof body.email === 'string' ? body.email.trim().toLowerCase() : '';
    if (!isValidEmail(email)) {
      res.status(400).json({ error: 'Enter a valid account email address.' });
      return;
    }

    const user = store.findUserByEmail(email);
    if (!user) {
      logEvent({
        userId: null,
        eventType: 'reset_requested',
        severity: 'warning',
        ipAddress: getClientIp(req),
        userAgent: getUserAgent(req),
        summary: 'Password reset requested for an unregistered address (no mail sent)',
      });
      res.json({ ok: true });
      return;
    }

    const created = store.createPasswordResetToken(user.id);
    const forwardedHost =
      typeof req.headers['x-forwarded-host'] === 'string'
        ? req.headers['x-forwarded-host'].split(',')[0].trim()
        : '';
    const host = forwardedHost || req.headers.host || `localhost:${env.port}`;
    const proto = isHttpsRequest(req) ? 'https' : 'http';
    const resetUrl = `${proto}://${host}/?reset_token=${encodeURIComponent(created.rawToken)}`;

    logEvent({
      userId: user.id,
      eventType: 'reset_requested',
      severity: 'info',
      ipAddress: getClientIp(req),
      userAgent: getUserAgent(req),
      summary: 'Single-use password reset link queued for delivery (expires in 15 minutes)',
    });

    res.json({ ok: true });

    void mailer
      .send({
        to: user.email,
        subject: 'GhostLedger password reset',
        text: [
          'Someone requested a single-use password reset link for your GhostLedger account.',
          '',
          `Open this link within 15 minutes to set a new password: ${resetUrl}`,
          '',
          'If this was not you, ignore this message — the link expires on its own and your password stays unchanged.',
        ].join('\n'),
      })
      .then(() =>
        logEvent({
          userId: user.id,
          eventType: 'mail_delivered',
          severity: 'info',
          ipAddress: getClientIp(req),
          userAgent: getUserAgent(req),
          summary: `Password reset email delivered via ${mailer.kind} transport`,
        })
      )
      .catch((err: unknown) => {
        // Misconfiguration and relay failures must be visible server-side; the
        // client still sees only { ok: true } either way.
        logEvent({
          userId: user.id,
          eventType: 'mail_delivery_failed',
          severity: 'critical',
          ipAddress: getClientIp(req),
          userAgent: getUserAgent(req),
          summary: `Password reset email not delivered: ${err instanceof Error ? err.message : 'unknown error'}`,
        });
      });
  });

  // Display form for a reset link: first character + *** + domain. The raw
  // address stays out of the validate response (P0-1).
  const maskEmail = (email: string): string => {
    const at = email.indexOf('@');
    if (at < 1) return '***';
    return `${email[0]}***${email.slice(at)}`;
  };

  // Validate a 15-minute reset link. Metadata only — the encrypted envelopes
  // are released solely by POST /api/auth/reset-challenge below, which needs
  // BOTH reset factors (emailed token + offline recovery verifier).
  app.get('/api/auth/reset-validate', authRateLimiter, (req: Request, res: Response) => {
    const token = typeof req.query.token === 'string' ? req.query.token.trim() : '';
    const check = store.inspectPasswordResetToken(token);
    if (!check.valid || !check.user) {
      logEvent({
        eventType: 'reset_invalid_or_expired',
        severity: 'warning',
        ipAddress: getClientIp(req),
        userAgent: getUserAgent(req),
        summary: `Rejected ${check.reason || 'invalid'} password reset token`,
      });
      res.status(410).json({
        valid: false,
        reason: check.reason || 'invalid',
        error:
          check.reason === 'expired'
            ? 'This password reset link expired after the 15-minute limit.'
            : check.reason === 'used'
              ? 'This single-use password reset link was already redeemed.'
              : 'Invalid password reset token.',
      });
      return;
    }

    res.json({
      valid: true,
      maskedEmail: maskEmail(check.user.email),
      expiresAt: check.expiresAt,
      remainingSeconds: check.remainingSeconds,
    });
  });

  // Release the encrypted envelopes only to a holder of both reset factors.
  // The token alone is email possession; the recovery verifier is the offline
  // second factor. Mirrors the recover-offline challenge pattern. Does NOT
  // consume the token — reset-confirm remains the single use.
  app.post('/api/auth/reset-challenge', authRateLimiter, requirePreAuthCsrf, asyncRoute(async (req: Request, res: Response) => {
    const body = req.body as Record<string, unknown>;
    const token = typeof body.token === 'string' ? body.token.trim() : '';
    const recoveryVerifier = typeof body.recoveryVerifier === 'string' ? body.recoveryVerifier : '';
    if (!token || recoveryVerifier.length < 32) {
      res.status(400).json({ error: 'Reset token and recovery key are required.' });
      return;
    }

    const check = store.inspectPasswordResetToken(token);
    if (!check.valid || !check.user) {
      logEvent({
        eventType: 'reset_invalid_or_expired',
        severity: 'warning',
        ipAddress: getClientIp(req),
        userAgent: getUserAgent(req),
        summary: `Rejected ${check.reason || 'invalid'} password reset token at challenge`,
      });
      res.status(410).json({
        error: 'This password reset link is invalid, already used, or expired after 15 minutes.',
      });
      return;
    }

    if (!(await verifySecretScrypt(recoveryVerifier, check.user.recovery_verifier_hash))) {
      logEvent({
        userId: check.user.id,
        eventType: 'auth_failed',
        severity: 'warning',
        ipAddress: getClientIp(req),
        userAgent: getUserAgent(req),
        summary: 'Recovery key mismatch during reset challenge',
      });
      res.status(401).json({ error: 'Recovery key could not be verified.' });
      return;
    }

    res.json({
      accountEnvelope: check.user.account_envelope,
      vaultEnvelope: check.user.vault_envelope,
    });
  }));

  // Consume 15-minute single-use password reset token
  app.post('/api/auth/reset-confirm', authRateLimiter, requirePreAuthCsrf, asyncRoute(async (req: Request, res: Response) => {
    const body = req.body as Record<string, unknown>;
    const token = typeof body.token === 'string' ? body.token.trim() : '';
    const newPassword = typeof body.newPassword === 'string' ? body.newPassword : '';
    const recoveryVerifier = typeof body.recoveryVerifier === 'string' ? body.recoveryVerifier : '';
    const accountEnvelope = parseJsonStringField(body.accountEnvelope, 16_384);
    const vaultEnvelope = parseJsonStringField(body.vaultEnvelope, 6_000_000);

    if (!token || newPassword.length < MIN_PASSWORD_LENGTH || recoveryVerifier.length < 32 || !accountEnvelope || !vaultEnvelope) {
      res.status(400).json({ error: 'Valid token, 10+ character password, and vault envelope are required.' });
      return;
    }

    const inspection = store.inspectPasswordResetToken(token);
    if (!inspection.valid || !inspection.user) {
      logEvent({
        eventType: 'reset_invalid_or_expired',
        severity: 'warning',
        ipAddress: getClientIp(req),
        userAgent: getUserAgent(req),
        summary: `Attempted password reset with ${inspection.reason || 'invalid'} token`,
      });
      res.status(410).json({
        error: 'This password reset link is invalid, already used, or expired after 15 minutes.',
      });
      return;
    }

    // The 15-minute link is only ever a second factor: the recovery verifier
    // must match the stored hash. Otherwise anyone who knows the email can mint
    // a token and replace the vault.
    if (!(await verifySecretScrypt(recoveryVerifier, inspection.user.recovery_verifier_hash))) {
      logEvent({
        userId: inspection.user.id,
        eventType: 'auth_failed',
        severity: 'warning',
        ipAddress: getClientIp(req),
        userAgent: getUserAgent(req),
        summary: 'Recovery key mismatch during 15-minute link reset',
      });
      res.status(401).json({ error: 'Recovery key could not be verified.' });
      return;
    }

    const updatedUser = await store.consumePasswordResetToken({
      rawToken: token,
      newPassword,
      accountEnvelope,
      vaultEnvelope,
    });
    const issued = issueAuthenticatedCookie(req, res, updatedUser.id);

    logEvent({
      userId: updatedUser.id,
      eventType: 'reset_completed',
      severity: 'info',
      ipAddress: getClientIp(req),
      userAgent: getUserAgent(req),
      summary: 'Completed single-use 15-minute password reset link and rotated active sessions',
    });

    res.json({
      authenticated: true,
      csrfToken: issued.csrfToken,
      user: sanitizeUserResponse(updatedUser),
    });
  }));

  // Sync encrypted vault & locked profile metadata
  app.put('/api/vault', requireAuth, (req: AuthenticatedRequest, res: Response) => {
    const body = req.body as Record<string, unknown>;
    const vaultEnvelope = parseJsonStringField(body.vaultEnvelope, 6_000_000);
    if (!vaultEnvelope) {
      res.status(400).json({ error: 'Valid encrypted vault envelope is required.' });
      return;
    }
    // Optional: carried by the client's KDF upgrade re-wrap. Same validation as every other
    // accountEnvelope write path; the server never parses the encrypted payload itself.
    let accountEnvelope: string | null | undefined;
    if (body.accountEnvelope !== undefined) {
      accountEnvelope = parseJsonStringField(body.accountEnvelope, 6_000_000);
      if (!accountEnvelope) {
        res.status(400).json({ error: 'Valid encrypted account envelope is required.' });
        return;
      }
    }

    // Recheck digest scheduling (Stage 2.6 Wave B): a boolean and a bare integer
    // epoch — zero broker ids, zero names. The server never parses the envelope.
    let recheckAlertsEnabled: boolean | undefined;
    if (body.recheckAlertsEnabled !== undefined) {
      if (typeof body.recheckAlertsEnabled !== 'boolean') {
        res.status(400).json({ error: 'recheckAlertsEnabled must be a boolean.' });
        return;
      }
      recheckAlertsEnabled = body.recheckAlertsEnabled;
    }
    let nextRecheckAt: number | null | undefined;
    if (body.nextRecheckAt !== undefined) {
      const raw = body.nextRecheckAt;
      if (raw === null) {
        nextRecheckAt = null;
      } else if (
        typeof raw === 'number' &&
        Number.isSafeInteger(raw) &&
        raw >= 0 &&
        raw <= 4_102_444_800_000 // hard ceiling: year 2100
      ) {
        nextRecheckAt = raw;
      } else {
        res.status(400).json({ error: 'nextRecheckAt must be null or an integer epoch (ms).' });
        return;
      }
    }

    const updated = store.updateUserVault({
      userId: req.authUser!.id,
      vaultEnvelope,
      accountEnvelope: accountEnvelope ?? undefined,
      recheckAlertsEnabled,
      nextRecheckAt,
    });

    res.json({
      ok: true,
      user: sanitizeUserResponse(updated),
    });
  });

  // The one read the Profile toggle needs — the flag only, never any vault data.
  app.get('/api/recheck-alerts', requireAuth, (req: AuthenticatedRequest, res: Response) => {
    res.json({ recheckAlertsEnabled: Boolean(req.authUser!.recheck_alerts_enabled) });
  });

  // --- content-addressed encrypted evidence blobs -------------------------------------
  // The vault envelope is capped at 6 MB, so screenshots travel separately: same AES-GCM
  // vault key, addressed by the plaintext SHA-256 the vault already stores. The server
  // holds ciphertext and a digest — never a filename, a broker id or an image.
  const MAX_BLOB_CIPHERTEXT_CHARS = 6_000_000;
  const BLOB_SHA_RE = /^[a-f0-9]{64}$/;
  const B64_RE = /^[A-Za-z0-9+/]+={0,2}$/;

  app.put('/api/evidence-blob/:sha256', requireAuth, (req: AuthenticatedRequest, res: Response) => {
    const sha = req.params.sha256;
    if (!BLOB_SHA_RE.test(sha)) {
      res.status(400).json({ error: 'Blob id must be a lowercase SHA-256 hex digest.' });
      return;
    }
    const body = req.body as Record<string, unknown>;
    const ivB64 = typeof body.ivB64 === 'string' ? body.ivB64 : '';
    const ciphertextB64 = typeof body.ciphertextB64 === 'string' ? body.ciphertextB64 : '';
    if (!ivB64 || ivB64.length > 64 || !B64_RE.test(ivB64)) {
      res.status(400).json({ error: 'Valid blob IV is required.' });
      return;
    }
    if (!ciphertextB64 || !B64_RE.test(ciphertextB64)) {
      res.status(400).json({ error: 'Valid encrypted blob is required.' });
      return;
    }
    if (ciphertextB64.length > MAX_BLOB_CIPHERTEXT_CHARS) {
      res.status(413).json({ error: 'Encrypted blob exceeds the per-blob size limit.' });
      return;
    }
    store.putEvidenceBlob({
      userId: req.authUser!.id,
      blobSha256: sha,
      ivB64,
      ciphertextB64,
    });
    res.json({ ok: true });
  });

  app.get('/api/evidence-blob/:sha256', requireAuth, (req: AuthenticatedRequest, res: Response) => {
    const sha = req.params.sha256;
    if (!BLOB_SHA_RE.test(sha)) {
      res.status(400).json({ error: 'Blob id must be a lowercase SHA-256 hex digest.' });
      return;
    }
    const blob = store.getEvidenceBlob({ userId: req.authUser!.id, blobSha256: sha });
    // 404, not 403: another account's blob must not even confirm that it exists.
    if (!blob) {
      res.status(404).json({ error: 'Blob not found.' });
      return;
    }
    res.json({ ivB64: blob.iv_b64, ciphertextB64: blob.ciphertext_b64 });
  });

  // Authenticated password rotation
  app.post('/api/auth/change-password', authRateLimiter, requireAuth, asyncRoute(async (req: AuthenticatedRequest, res: Response) => {
    const body = req.body as Record<string, unknown>;
    const currentPassword = typeof body.currentPassword === 'string' ? body.currentPassword : '';
    const newPassword = typeof body.newPassword === 'string' ? body.newPassword : '';
    const accountEnvelope = parseJsonStringField(body.accountEnvelope, 16_384);
    const vaultEnvelope = parseJsonStringField(body.vaultEnvelope, 6_000_000);

    if (!(await verifySecretScrypt(currentPassword, req.authUser!.password_hash))) {
      logEvent({
        userId: req.authUser!.id,
        eventType: 'auth_failed',
        severity: 'warning',
        ipAddress: getClientIp(req),
        userAgent: getUserAgent(req),
        summary: 'Incorrect current password supplied during password change',
      });
      res.status(401).json({ error: 'Current password is incorrect.' });
      return;
    }
    if (newPassword.length < MIN_PASSWORD_LENGTH || !accountEnvelope || !vaultEnvelope) {
      res.status(400).json({ error: 'New password must be at least 10 characters.' });
      return;
    }

    store.deleteUserSessions(req.authUser!.id);
    await store.updateUserPasswordAndEnvelopes({
      userId: req.authUser!.id,
      newPassword,
      accountEnvelope,
      vaultEnvelope,
    });
    const issued = issueAuthenticatedCookie(req, res, req.authUser!.id);

    logEvent({
      userId: req.authUser!.id,
      eventType: 'password_changed',
      severity: 'info',
      ipAddress: getClientIp(req),
      userAgent: getUserAgent(req),
      summary: 'Vault password updated and session cookie rotated',
    });

    res.json({
      ok: true,
      csrfToken: issued.csrfToken,
    });
  }));

  // Authenticated recovery key rotation
  app.post('/api/auth/rotate-recovery', authRateLimiter, requireAuth, asyncRoute(async (req: AuthenticatedRequest, res: Response) => {
    const body = req.body as Record<string, unknown>;
    const currentPassword = typeof body.currentPassword === 'string' ? body.currentPassword : '';
    const recoveryVerifier = typeof body.recoveryVerifier === 'string' ? body.recoveryVerifier : '';
    const accountEnvelope = parseJsonStringField(body.accountEnvelope, 16_384);
    const vaultEnvelope = parseJsonStringField(body.vaultEnvelope, 6_000_000);

    if (!(await verifySecretScrypt(currentPassword, req.authUser!.password_hash))) {
      logEvent({
        userId: req.authUser!.id,
        eventType: 'auth_failed',
        severity: 'warning',
        ipAddress: getClientIp(req),
        userAgent: getUserAgent(req),
        summary: 'Incorrect password supplied during recovery key rotation',
      });
      res.status(401).json({ error: 'Current password is incorrect.' });
      return;
    }
    if (recoveryVerifier.length < 32 || !accountEnvelope || !vaultEnvelope) {
      res.status(400).json({ error: 'Malformed recovery key rotation payload.' });
      return;
    }

    await store.updateUserRecoveryAndEnvelopes({
      userId: req.authUser!.id,
      recoveryVerifier,
      accountEnvelope,
      vaultEnvelope,
    });

    logEvent({
      userId: req.authUser!.id,
      eventType: 'recovery_rotated',
      severity: 'info',
      ipAddress: getClientIp(req),
      userAgent: getUserAgent(req),
      summary: 'Offline recovery key rotated and old key invalidated',
    });

    res.json({ ok: true });
  }));

  // Account & database wipe
  app.delete('/api/account', authRateLimiter, requireAuth, asyncRoute(async (req: AuthenticatedRequest, res: Response) => {
    const body = req.body as Record<string, unknown>;
    const password = typeof body.password === 'string' ? body.password : '';
    const confirmationText = typeof body.confirmationText === 'string' ? body.confirmationText.trim() : '';

    if (confirmationText !== 'DELETE') {
      res.status(400).json({ error: 'Type DELETE exactly to confirm account removal.' });
      return;
    }
    if (!(await verifySecretScrypt(password, req.authUser!.password_hash))) {
      logEvent({
        userId: req.authUser!.id,
        eventType: 'auth_failed',
        severity: 'warning',
        ipAddress: getClientIp(req),
        userAgent: getUserAgent(req),
        summary: 'Blocked account wipe due to incorrect password',
      });
      res.status(401).json({ error: 'Wipe rejected: incorrect password. Nothing was deleted.' });
      return;
    }

    const userId = req.authUser!.id;
    const deletionReceipt = store.deleteUserAccount(userId);
    logEvent({
      eventType: 'account_wiped',
      severity: 'info',
      ipAddress: getClientIp(req),
      userAgent: getUserAgent(req),
      summary: 'User account, sessions, and encrypted vault purged from SQLite',
    });

    for (const cleared of formatCookieClearFlags(SESSION_COOKIE_NAME)) {
      res.append('Set-Cookie', cleared);
    }
    const csrfToken = ensurePreCsrfCookie(req, res);
    // The receipt proves which deletion this response refers to without containing any
    // personal data; the client shows it and can keep it after the account is gone.
    res.json({ ok: true, csrfToken, deletionReceipt });
  }));

  // Security monitoring feed for authenticated user
  app.get('/api/security/events', requireAuth, (req: AuthenticatedRequest, res: Response) => {
    const events = store.getSecurityEventsForUser(req.authUser!.id, 25);
    const blockedProbes24h = store.getBlockedProbeCountLast24h();

    res.json({
      events,
      posture: {
        httpsEnforced: env.enforceHttps,
        cspActive: true,
        csrfActive: true,
        corsRestricted: true,
        rateLimitingActive: true,
        parameterizedSql: true,
        httpOnlySessionCookies: true,
        envHealthy: env.suspiciousViteVars.length === 0,
        blockedProbes24h,
      },
    });
  });

  // Stateless Have I Been Pwned breach proxy (never logs or persists queried email)
  app.get(
    '/api/exposure/breaches',
    exposureRateLimiter,
    requireAuth,
    async (req: AuthenticatedRequest, res: Response) => {
      const email = typeof req.query.email === 'string' ? req.query.email : '';
      const result = await lookupBreachesStateless({
        email,
        hibpApiKey: env.hibpApiKey,
      });
      if ('retryAfter' in result && result.retryAfter) {
        res.setHeader('Retry-After', result.retryAfter);
      }
      res.status(result.status).json(result.body);
    }
  );

  // Unknown API routes return strict JSON 404 (never fall through to SPA HTML)
  app.all('/api/*', (_req: Request, res: Response) => {
    res.status(404).json({ error: 'API endpoint not found.' });
  });

  if (!env.isProduction) {
    const { createServer: createViteServer } = await import('vite');
    const vite = await createViteServer({
      server: { middlewareMode: true },
      appType: 'spa',
    });
    app.use(vite.middlewares);
  } else {
    const distDir = path.resolve(process.cwd(), 'dist');
    app.use(
      express.static(distDir, {
        dotfiles: 'deny',
        index: 'index.html',
      })
    );
    app.get('*', (_req: Request, res: Response) => {
      const indexFile = path.join(distDir, 'index.html');
      if (fs.existsSync(indexFile)) {
        res.sendFile(indexFile);
      } else {
        res.status(404).send('Build output not found.');
      }
    });
  }

  // Single JSON error handler: rejections from async routes (and anything else calling
  // next(err)) must not fall through to the SPA or leak a stack trace to the client.
  app.use((err: unknown, req: Request, res: Response, next: NextFunction) => {
    if (res.headersSent) {
      next(err);
      return;
    }
    const detail = err instanceof Error ? err.message : String(err);
    logEvent({
      eventType: 'server_error',
      severity: 'critical',
      ipAddress: getClientIp(req),
      userAgent: getUserAgent(req),
      summary: `Unhandled route error: ${detail.slice(0, 200)}`,
    });
    res.status(500).json({ error: 'Internal server error.' });
  });

  app.listen(env.port, '0.0.0.0', () => {
    console.log(
      `GhostLedger security server listening on http://0.0.0.0:${env.port} (${env.nodeEnv})`
    );
  });
}

void startServer();
