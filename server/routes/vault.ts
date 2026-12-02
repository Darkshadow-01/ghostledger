import type { NextFunction, Request, Response } from 'express';
import { sha256HexServer, verifySecretScrypt } from '../db.ts';
import {
  formatCookieClearFlags,
  getClientIp,
  getUserAgent,
  SESSION_COOKIE_NAME,
} from '../security.ts';
import {
  asyncRoute,
  parseJsonStringField,
  type AuthenticatedRequest,
  type ServerContext,
} from '../app-context.ts';

export function registerVaultRoutes(ctx: ServerContext): void {
  const {
    app,
    store,
    env,
    logEvent,
    authRateLimiter,
    requireAuth,
    ensurePreCsrfCookie,
    sanitizeUserResponse,
  } = ctx;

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
}
