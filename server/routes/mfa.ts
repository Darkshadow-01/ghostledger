import type { NextFunction, Request, Response } from 'express';
import crypto from 'node:crypto';
import { sha256HexServer, verifySecretScrypt } from '../db.ts';
import { encryptMfaSecret } from '../mfa-secret.ts';
import {
  base32Decode,
  base32Encode,
  buildOtpauthUri,
  generateTotpSecret,
  verifyTotp,
} from '../totp.ts';
import { getClientIp, getUserAgent } from '../security.ts';
import {
  asyncRoute,
  normalizeRecoveryCode,
  readMfaPlain,
  type AuthenticatedRequest,
  type ServerContext,
} from '../app-context.ts';

export function registerMfaRoutes(ctx: ServerContext): void {
  const {
    app,
    store,
    env,
    logEvent,
    mfaRateLimiter,
    requireAuth,
    requirePreAuthCsrf,
    issueAuthenticatedCookie,
    sanitizeUserResponse,
  } = ctx;

  // --- TOTP MFA --------------------------------------------------------------------------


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
}
