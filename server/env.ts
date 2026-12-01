import 'dotenv/config';
import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';

export interface ServerEnvConfig {
  port: number;
  /** Express `trust proxy` setting: false, true, or a hop count. */
  trustProxy: boolean | number;
  nodeEnv: string;
  isProduction: boolean;
  enforceHttps: boolean;
  appUrl: string | null;
  allowedOrigins: string[];
  dbPath: string;
  sessionSecret: Buffer;
  mfaEncryptionKey: Buffer;
  hasConfiguredSessionSecret: boolean;
  hibpApiKey: string | null;
  suspiciousViteVars: string[];
  /** SMTP relay (smtp:// or smtps://) for outbound mail; null = not configured. */
  smtpUrl: string | null;
  smtpUser: string | null;
  smtpPass: string | null;
  smtpFrom: string;
  /**
   * Dev/test NDJSON outbox path. Only ever written when explicitly set — the
   * default is null so no build or deployment writes reset links to disk.
   */
  mailOutboxPath: string | null;
}

let cachedFallbackSecret: Buffer | null = null;

function loadOrCreateDevSessionSecret(dbPath: string): Buffer {
  if (cachedFallbackSecret) return cachedFallbackSecret;
  const secretDir = path.dirname(dbPath);
  const secretFile = path.join(secretDir, '.session-secret');
  try {
    fs.mkdirSync(secretDir, { recursive: true });
    if (fs.existsSync(secretFile)) {
      const existing = fs.readFileSync(secretFile, 'utf8').trim();
      if (existing.length >= 64) {
        cachedFallbackSecret = Buffer.from(existing, 'hex');
        return cachedFallbackSecret;
      }
    }
    const generated = crypto.randomBytes(32);
    fs.writeFileSync(secretFile, generated.toString('hex'), { mode: 0o600 });
    cachedFallbackSecret = generated;
    return generated;
  } catch {
    cachedFallbackSecret = crypto.randomBytes(32);
    return cachedFallbackSecret;
  }
}

function normalizeOrigin(raw: string): string | null {
  const trimmed = raw.trim().replace(/^["']|["']$/g, '');
  if (!trimmed || trimmed === 'MY_APP_URL') return null;
  try {
    const parsed = new URL(trimmed);
    if (parsed.protocol !== 'http:' && parsed.protocol !== 'https:') {
      return null;
    }
    return parsed.origin;
  } catch {
    return null;
  }
}

/**
 * Parse TRUST_PROXY into Express's `trust proxy` setting.
 *
 * The default matters more than the parsing: outside production the server is usually reached
 * directly, so nothing is trusted; in production it sits behind exactly one proxy hop. Express
 * treats `true` as "trust every proxy", which would make req.ip (and the rate-limit key)
 * attacker-controlled, so `true` is only ever an explicit operator choice — never a default.
 */
export function parseTrustProxy(raw: string, isProduction: boolean): boolean | number {
  const fallback = isProduction ? 1 : false;
  const value = raw.trim().toLowerCase();
  if (value === '') return fallback;
  if (value === 'false' || value === 'off' || value === '0') return false;
  if (value === 'true' || value === 'on') return true;
  const hops = Number(value);
  return Number.isInteger(hops) && hops > 0 ? hops : fallback;
}

export function loadServerEnv(): ServerEnvConfig {
  const nodeEnv = process.env.NODE_ENV || 'development';
  const isProduction = nodeEnv === 'production';
  const portRaw = Number(process.env.PORT || '3000');
  const port = Number.isFinite(portRaw) && portRaw > 0 ? portRaw : 3000;

  const enforceHttps =
    process.env.ENFORCE_HTTPS === 'true' || isProduction;

  const trustProxy = parseTrustProxy(process.env.TRUST_PROXY ?? '', isProduction);

  const appUrl = process.env.APP_URL ? normalizeOrigin(process.env.APP_URL) : null;

  const extraOrigins = (process.env.ALLOWED_ORIGINS || '')
    .split(',')
    .map((item) => normalizeOrigin(item))
    .filter((item): item is string => Boolean(item));

  const allowedOrigins = Array.from(
    new Set([
      ...(appUrl ? [appUrl] : []),
      ...extraOrigins,
      ...(!isProduction ? [`http://localhost:${port}`, `http://127.0.0.1:${port}`] : []),
    ])
  );

  const dbPathRaw = (process.env.DB_PATH || '').trim();
  const dbPath = dbPathRaw
    ? path.resolve(process.cwd(), dbPathRaw)
    : path.resolve(process.cwd(), '.data', 'ghostledger.db');

  const rawSecret = (process.env.SESSION_SECRET || '').trim();
  const hasConfiguredSessionSecret = rawSecret.length >= 32;
  const sessionSecret = hasConfiguredSessionSecret
    ? crypto.createHash('sha256').update(rawSecret).digest()
    : loadOrCreateDevSessionSecret(dbPath);

  // P0-2: TOTP seeds are encrypted at rest under MFA_ENCRYPTION_KEY. Production
  // refuses to boot without an explicit key; elsewhere it falls back to the
  // session secret so dev/test keeps working.
  const rawMfaKey = (process.env.MFA_ENCRYPTION_KEY || '').trim();
  if (isProduction && rawMfaKey.length < 32) {
    throw new Error(
      'MFA_ENCRYPTION_KEY must be set to at least 32 characters in production (it encrypts TOTP seeds at rest)'
    );
  }
  const mfaEncryptionKey = Buffer.from(
    crypto.hkdfSync(
      'sha256',
      rawMfaKey.length > 0 ? rawMfaKey : sessionSecret,
      'ghostledger-mfa-at-rest',
      'v1',
      32
    )
  );

  const suspiciousViteVars = Object.keys(process.env).filter(
    (key) =>
      key.startsWith('VITE_') &&
      /(SECRET|PRIVATE|PASSWORD|DATABASE|DB_|TOKEN|API_KEY)/i.test(key)
  );

  const hibpApiKeyRaw = (process.env.HIBP_API_KEY || '').trim();
  const hibpApiKey = hibpApiKeyRaw.length > 0 ? hibpApiKeyRaw : null;

  const smtpUrlRaw = (process.env.SMTP_URL || '').trim();
  const smtpUrl =
    smtpUrlRaw.length > 0 && /^smtps?:\/\//i.test(smtpUrlRaw) ? smtpUrlRaw : null;
  const smtpUserRaw = (process.env.SMTP_USER || '').trim();
  const smtpPassRaw = process.env.SMTP_PASS || '';
  const smtpFrom = (process.env.SMTP_FROM || '').trim() || 'GhostLedger <no-reply@localhost>';

  const mailOutboxPathRaw = (process.env.MAIL_OUTBOX_PATH || '').trim();
  const mailOutboxPath =
    mailOutboxPathRaw.length > 0 ? path.resolve(process.cwd(), mailOutboxPathRaw) : null;

  return {
    port,
    trustProxy,
    nodeEnv,
    isProduction,
    enforceHttps,
    appUrl,
    allowedOrigins,
    dbPath,
    sessionSecret,
    mfaEncryptionKey,
    hasConfiguredSessionSecret,
    hibpApiKey,
    suspiciousViteVars,
    smtpUrl,
    smtpUser: smtpUserRaw.length > 0 ? smtpUserRaw : null,
    smtpPass: smtpPassRaw.length > 0 ? smtpPassRaw : null,
    smtpFrom,
    mailOutboxPath,
  };
}
