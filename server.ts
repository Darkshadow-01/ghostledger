import fs from 'node:fs';
import path from 'node:path';
import express, { type NextFunction, type Request, type Response } from 'express';
import { GhostLedgerStore } from './server/db.ts';
import { loadServerEnv } from './server/env.ts';
import { createMailer } from './server/mailer.ts';
import { dispatchDueRecheckDigests } from './server/scheduler.ts';
import {
  exposedFileGuard,
  getClientIp,
  getUserAgent,
  httpsEnforcementMiddleware,
  securityHeadersMiddleware,
  strictCorsMiddleware,
} from './server/security.ts';
import { createServerContext } from './server/app-context.ts';
import { requestLogging } from './server/request-log.ts';
import { registerAuthRoutes } from './server/routes/auth.ts';
import { registerMfaRoutes } from './server/routes/mfa.ts';
import { registerVaultRoutes } from './server/routes/vault.ts';
import { registerOpsRoutes } from './server/routes/ops.ts';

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

  // 6. Structured, zero-PII request log (allowlisted fields only)
  app.use(requestLogging((line) => console.log(JSON.stringify(line))));

  // 7. Shared session/CSRF helpers, rate limiters and domain routes
  const ctx = createServerContext({ app, env, store, logEvent, mailer });
  app.use('/api', ctx.apiRateLimiter);
  registerAuthRoutes(ctx);
  registerMfaRoutes(ctx);
  registerVaultRoutes(ctx);
  registerOpsRoutes(ctx);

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
