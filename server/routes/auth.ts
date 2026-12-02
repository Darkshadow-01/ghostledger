import type { NextFunction, Request, Response } from 'express';
import crypto from 'node:crypto';
import { MAX_PASSWORD_LENGTH, MIN_PASSWORD_LENGTH } from '../../src/lib/auth-validation.ts';
import { sha256HexServer, verifySecretScrypt } from '../db.ts';
import {
  formatCookieClearFlags,
  getClientIp,
  getUserAgent,
  isHttpsRequest,
  parseCookies,
  SESSION_COOKIE_NAME,
} from '../security.ts';
import {
  asyncRoute,
  isValidEmail,
  normalizeRecoveryCode,
  parseJsonStringField,
  type AuthenticatedRequest,
  type ServerContext,
} from '../app-context.ts';

export function registerAuthRoutes(ctx: ServerContext): void {
  const {
    app,
    store,
    env,
    logEvent,
    mailer,
    authRateLimiter,
    mfaRateLimiter,
    requireAuth,
    requirePreAuthCsrf,
    resolveSession,
    ensurePreCsrfCookie,
    issueAuthenticatedCookie,
    sanitizeUserResponse,
  } = ctx;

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
}
